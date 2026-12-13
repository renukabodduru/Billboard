import type {
  ExpenseSplit,
  GroupMember,
  Settlement,
  SplitShare,
} from "@/types/database";

export interface MemberBalanceSummary {
  memberId: string;
  displayName: string;
  email: string | null;
  role: "owner" | "member";
  totalPaid: number;
  totalShare: number;
  settlementsPaid: number;
  settlementsReceived: number;
  /** Positive = should receive money; Negative = owes money */
  netBalance: number;
}

export interface SuggestedSettlement {
  fromMemberId: string;
  fromName: string;
  toMemberId: string;
  toName: string;
  amount: number;
  currency: string;
}

function toCents(amount: number): number {
  return Math.round(amount * 100);
}

function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

/**
 * Splits `totalAmount` equally across `memberIds` with zero rounding drift
 * by distributing leftover cents deterministically to the first N participants.
 */
export function computeEqualShares(
  totalAmount: number,
  memberIds: string[]
): SplitShare[] {
  if (memberIds.length === 0) {
    throw new Error("At least one participant is required to split an expense.");
  }
  const totalCents = toCents(totalAmount);
  if (totalCents <= 0) {
    throw new Error("Total amount must be greater than zero.");
  }

  const n = memberIds.length;
  const baseCents = Math.floor(totalCents / n);
  const remainder = totalCents - baseCents * n;

  return memberIds.map((memberId, idx) => ({
    member_id: memberId,
    amount: fromCents(baseCents + (idx < remainder ? 1 : 0)),
  }));
}

function validateParticipantAllocations(
  totalAmount: number,
  allocations: SplitShare[],
  validMemberIds: Set<string>,
  label: string
): { valid: boolean; error?: string; normalized: SplitShare[] } {
  if (allocations.length === 0) {
    return {
      valid: false,
      error: `At least one ${label} is required.`,
      normalized: [],
    };
  }

  const normalized: SplitShare[] = [];
  let sumCents = 0;

  for (const s of allocations) {
    if (!validMemberIds.has(s.member_id)) {
      return {
        valid: false,
        error: `${label} includes a participant not in this group.`,
        normalized: [],
      };
    }
    const cents = toCents(s.amount);
    if (cents < 0) {
      return {
        valid: false,
        error: `Individual ${label}s cannot be negative.`,
        normalized: [],
      };
    }
    sumCents += cents;
    normalized.push({ member_id: s.member_id, amount: fromCents(cents) });
  }

  const targetCents = toCents(totalAmount);
  if (Math.abs(sumCents - targetCents) > 1) {
    return {
      valid: false,
      error: `${label} sum (${fromCents(sumCents).toFixed(
        2
      )}) must equal total amount (${fromCents(targetCents).toFixed(2)}).`,
      normalized: [],
    };
  }

  return { valid: true, normalized };
}

export function validateCustomShares(
  totalAmount: number,
  shares: SplitShare[],
  validMemberIds: Set<string>
): { valid: boolean; error?: string; normalized: SplitShare[] } {
  return validateParticipantAllocations(
    totalAmount,
    shares,
    validMemberIds,
    "Custom share"
  );
}

export function validatePayerContributions(
  totalAmount: number,
  payers: SplitShare[],
  validMemberIds: Set<string>
): { valid: boolean; error?: string; normalized: SplitShare[] } {
  return validateParticipantAllocations(
    totalAmount,
    payers,
    validMemberIds,
    "Payer contribution"
  );
}

/**
 * Computes net participant balances and minimal greedy settlement transfers
 * (matching debtors to creditors).
 */
export function computeGroupBalancesAndSettlements(params: {
  currency: string;
  members: GroupMember[];
  splits: ExpenseSplit[];
  recordedSettlements: Settlement[];
}): {
  totalGroupSpend: number;
  memberBalances: MemberBalanceSummary[];
  suggestedSettlements: SuggestedSettlement[];
} {
  const { currency, members, splits, recordedSettlements } = params;

  const paidCents = new Map<string, number>();
  const shareCents = new Map<string, number>();
  const settledPaidCents = new Map<string, number>();
  const settledReceivedCents = new Map<string, number>();
  const nameById = new Map<string, string>();

  for (const m of members) {
    paidCents.set(m.id, 0);
    shareCents.set(m.id, 0);
    settledPaidCents.set(m.id, 0);
    settledReceivedCents.set(m.id, 0);
    nameById.set(m.id, m.display_name);
  }

  let totalSpendCents = 0;

  for (const split of splits) {
    const splitCents = toCents(split.total_amount);
    totalSpendCents += splitCents;

    const splitPayers = Array.isArray(split.payers)
      ? split.payers.filter((p) => toCents(p.amount) > 0)
      : [];

    if (splitPayers.length > 0) {
      for (const payer of splitPayers) {
        paidCents.set(
          payer.member_id,
          (paidCents.get(payer.member_id) ?? 0) + toCents(payer.amount)
        );
      }
    } else {
      paidCents.set(
        split.paid_by_member_id,
        (paidCents.get(split.paid_by_member_id) ?? 0) + splitCents
      );
    }

    const shares = Array.isArray(split.shares) ? split.shares : [];
    for (const share of shares) {
      shareCents.set(
        share.member_id,
        (shareCents.get(share.member_id) ?? 0) + toCents(share.amount)
      );
    }
  }

  for (const s of recordedSettlements) {
    if (s.status !== "recorded") continue;
    const amtCents = toCents(s.amount);
    settledPaidCents.set(
      s.from_member_id,
      (settledPaidCents.get(s.from_member_id) ?? 0) + amtCents
    );
    settledReceivedCents.set(
      s.to_member_id,
      (settledReceivedCents.get(s.to_member_id) ?? 0) + amtCents
    );
  }

  const memberBalances: MemberBalanceSummary[] = members.map((m) => {
    const paid = paidCents.get(m.id) ?? 0;
    const share = shareCents.get(m.id) ?? 0;
    const sPaid = settledPaidCents.get(m.id) ?? 0;
    const sRec = settledReceivedCents.get(m.id) ?? 0;
    // Net balance: what you paid + settlements you paid out - your share - settlements you received
    const net = paid + sPaid - share - sRec;

    return {
      memberId: m.id,
      displayName: m.display_name,
      email: m.email,
      role: m.role,
      totalPaid: fromCents(paid),
      totalShare: fromCents(share),
      settlementsPaid: fromCents(sPaid),
      settlementsReceived: fromCents(sRec),
      netBalance: fromCents(net),
    };
  });

  // Simplify debts: match largest debtor with largest creditor
  const creditors: Array<{ id: string; cents: number }> = [];
  const debtors: Array<{ id: string; cents: number }> = [];

  for (const b of memberBalances) {
    const netCents = toCents(b.netBalance);
    if (netCents > 0) {
      creditors.push({ id: b.memberId, cents: netCents });
    } else if (netCents < 0) {
      debtors.push({ id: b.memberId, cents: -netCents });
    }
  }

  creditors.sort((a, b) => b.cents - a.cents);
  debtors.sort((a, b) => b.cents - a.cents);

  const suggestedSettlements: SuggestedSettlement[] = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];
    const transferCents = Math.min(debtor.cents, creditor.cents);

    if (transferCents > 0) {
      suggestedSettlements.push({
        fromMemberId: debtor.id,
        fromName: nameById.get(debtor.id) ?? "Participant",
        toMemberId: creditor.id,
        toName: nameById.get(creditor.id) ?? "Participant",
        amount: fromCents(transferCents),
        currency,
      });
    }

    debtor.cents -= transferCents;
    creditor.cents -= transferCents;

    if (debtor.cents === 0) i++;
    if (creditor.cents === 0) j++;
  }

  return {
    totalGroupSpend: fromCents(totalSpendCents),
    memberBalances,
    suggestedSettlements,
  };
}
