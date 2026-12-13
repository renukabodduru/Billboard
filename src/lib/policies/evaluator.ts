import { withUserDb } from "@/lib/db";
import { convertReceiptCurrency } from "@/lib/fx/rates";
import { normalizeLineItemRow, normalizeReceiptRow } from "@/lib/receipts/queries";
import { toIsoDateString } from "@/lib/utils";
import type {
  PolicyViolation,
  Receipt,
  ReceiptLineItem,
  SpendingPolicy,
} from "@/types/database";

export interface EvaluatedViolation {
  policy_id: string;
  policy_name: string;
  violated_condition: string;
  actual_amount: number | null;
  allowed_limit: number | null;
  exceeded_amount: number | null;
  currency: string | null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getIsoWeekRange(isoDate: string): { start: string; end: string } {
  const date = new Date(`${isoDate}T00:00:00Z`);
  const day = date.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(date);
  monday.setUTCDate(date.getUTCDate() + diffToMonday);
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  return {
    start: monday.toISOString().slice(0, 10),
    end: sunday.toISOString().slice(0, 10),
  };
}

function getMonthRange(isoDate: string): { start: string; end: string } {
  const ym = isoDate.slice(0, 7);
  const [y, m] = ym.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    start: `${ym}-01`,
    end: `${ym}-${String(lastDay).padStart(2, "0")}`,
  };
}

export function evaluatePolicyAgainstData(params: {
  policy: Pick<
    SpendingPolicy,
    | "id"
    | "name"
    | "rule_type"
    | "category"
    | "threshold_amount"
    | "currency"
    | "prohibited_keywords"
    | "is_active"
  >;
  receipt: Pick<
    Receipt,
    | "merchant_name"
    | "category"
    | "notes"
    | "raw_ocr_text"
    | "transaction_date"
  >;
  lineItems: Array<Pick<ReceiptLineItem, "description">>;
  receiptAmountInPolicyCurrency: number | null;
  weeklyTotalInPolicyCurrency?: number;
  monthlyTotalInPolicyCurrency?: number;
  categoryMonthlyTotalInPolicyCurrency?: number;
}): EvaluatedViolation | null {
  const {
    policy,
    receipt,
    lineItems,
    receiptAmountInPolicyCurrency,
    weeklyTotalInPolicyCurrency = 0,
    monthlyTotalInPolicyCurrency = 0,
    categoryMonthlyTotalInPolicyCurrency = 0,
  } = params;

  if (!policy.is_active) return null;

  const limit =
    policy.threshold_amount !== null ? Number(policy.threshold_amount) : null;

  switch (policy.rule_type) {
    case "max_transaction": {
      if (
        limit === null ||
        receiptAmountInPolicyCurrency === null ||
        receiptAmountInPolicyCurrency <= limit
      ) {
        return null;
      }
      return {
        policy_id: policy.id,
        policy_name: policy.name,
        violated_condition: `Single receipt exceeds maximum limit of ${limit.toFixed(
          2
        )} ${policy.currency}`,
        actual_amount: round2(receiptAmountInPolicyCurrency),
        allowed_limit: round2(limit),
        exceeded_amount: round2(receiptAmountInPolicyCurrency - limit),
        currency: policy.currency,
      };
    }

    case "category_max_transaction": {
      if (
        !policy.category ||
        receipt.category?.toLowerCase() !== policy.category.toLowerCase() ||
        limit === null ||
        receiptAmountInPolicyCurrency === null ||
        receiptAmountInPolicyCurrency <= limit
      ) {
        return null;
      }
      return {
        policy_id: policy.id,
        policy_name: policy.name,
        violated_condition: `${policy.category} expense exceeds per-receipt limit of ${limit.toFixed(
          2
        )} ${policy.currency}`,
        actual_amount: round2(receiptAmountInPolicyCurrency),
        allowed_limit: round2(limit),
        exceeded_amount: round2(receiptAmountInPolicyCurrency - limit),
        currency: policy.currency,
      };
    }

    case "weekly_limit": {
      if (
        limit === null ||
        receiptAmountInPolicyCurrency === null ||
        weeklyTotalInPolicyCurrency <= limit
      ) {
        return null;
      }
      return {
        policy_id: policy.id,
        policy_name: policy.name,
        violated_condition: `Weekly spending exceeds limit of ${limit.toFixed(
          2
        )} ${policy.currency}`,
        actual_amount: round2(weeklyTotalInPolicyCurrency),
        allowed_limit: round2(limit),
        exceeded_amount: round2(weeklyTotalInPolicyCurrency - limit),
        currency: policy.currency,
      };
    }

    case "monthly_limit": {
      if (
        limit === null ||
        receiptAmountInPolicyCurrency === null ||
        monthlyTotalInPolicyCurrency <= limit
      ) {
        return null;
      }
      return {
        policy_id: policy.id,
        policy_name: policy.name,
        violated_condition: `Monthly spending exceeds limit of ${limit.toFixed(
          2
        )} ${policy.currency}`,
        actual_amount: round2(monthlyTotalInPolicyCurrency),
        allowed_limit: round2(limit),
        exceeded_amount: round2(monthlyTotalInPolicyCurrency - limit),
        currency: policy.currency,
      };
    }

    case "category_monthly_limit": {
      if (
        !policy.category ||
        receipt.category?.toLowerCase() !== policy.category.toLowerCase() ||
        limit === null ||
        receiptAmountInPolicyCurrency === null ||
        categoryMonthlyTotalInPolicyCurrency <= limit
      ) {
        return null;
      }
      return {
        policy_id: policy.id,
        policy_name: policy.name,
        violated_condition: `Monthly ${policy.category} spending exceeds limit of ${limit.toFixed(
          2
        )} ${policy.currency}`,
        actual_amount: round2(categoryMonthlyTotalInPolicyCurrency),
        allowed_limit: round2(limit),
        exceeded_amount: round2(categoryMonthlyTotalInPolicyCurrency - limit),
        currency: policy.currency,
      };
    }

    case "prohibited_keyword": {
      const keywords = (policy.prohibited_keywords ?? [])
        .map((k) => k.trim())
        .filter(Boolean);
      if (keywords.length === 0) return null;

      const haystack = [
        receipt.merchant_name ?? "",
        receipt.notes ?? "",
        ...lineItems.map((i) => i.description),
        receipt.raw_ocr_text ?? "",
      ].join("\n");

      const matched = keywords.filter((kw) => {
        const rx = new RegExp(`\\b${escapeRegExp(kw)}\\b`, "i");
        return rx.test(haystack);
      });

      if (matched.length === 0) return null;

      return {
        policy_id: policy.id,
        policy_name: policy.name,
        violated_condition: `Prohibited item or keyword detected: ${matched.join(
          ", "
        )}`,
        actual_amount:
          receiptAmountInPolicyCurrency !== null
            ? round2(receiptAmountInPolicyCurrency)
            : null,
        allowed_limit: 0,
        exceeded_amount:
          receiptAmountInPolicyCurrency !== null
            ? round2(receiptAmountInPolicyCurrency)
            : null,
        currency: policy.currency,
      };
    }

    default:
      return null;
  }
}

async function resolveAmountInCurrency(
  receipt: Pick<
    Receipt,
    | "total_amount"
    | "original_currency"
    | "converted_amount"
    | "reporting_currency"
    | "transaction_date"
  >,
  targetCurrency: string
): Promise<number | null> {
  if (receipt.total_amount === null) return null;
  const target = targetCurrency.toUpperCase();
  if (receipt.original_currency?.toUpperCase() === target) {
    return receipt.total_amount;
  }
  if (
    receipt.reporting_currency?.toUpperCase() === target &&
    receipt.converted_amount !== null
  ) {
    return receipt.converted_amount;
  }
  if (!receipt.original_currency) return null;

  const conv = await convertReceiptCurrency({
    totalAmount: receipt.total_amount,
    originalCurrency: receipt.original_currency,
    transactionDate: receipt.transaction_date,
    reportingCurrency: target,
  });
  return conv.convertedAmount;
}

export async function evaluateReceiptPolicies(
  userId: string,
  receiptId: string,
  options?: { writeLog?: boolean }
): Promise<PolicyViolation[]> {
  const context = await withUserDb(userId, async (client) => {
    const receiptRes = await client.query<Receipt>(
      `select * from public.receipts where id = $1 and user_id = $2`,
      [receiptId, userId]
    );
    const itemsRes = await client.query<ReceiptLineItem>(
      `select * from public.receipt_line_items
       where receipt_id = $1 and user_id = $2
       order by line_order asc`,
      [receiptId, userId]
    );
    const policiesRes = await client.query<SpendingPolicy>(
      `select * from public.spending_policies
       where user_id = $1 and is_active = true`,
      [userId]
    );

    const rawReceipt = receiptRes.rows[0];
    if (!rawReceipt) return null;

    return {
      receipt: normalizeReceiptRow(rawReceipt),
      lineItems: itemsRes.rows.map(normalizeLineItemRow),
      policies: policiesRes.rows.map((p) => ({
        ...p,
        threshold_amount:
          p.threshold_amount !== null ? Number(p.threshold_amount) : null,
      })),
    };
  });

  if (!context) return [];

  const { receipt, lineItems, policies } = context;

  if (policies.length === 0) {
    await withUserDb(userId, async (client) => {
      await client.query(
        `delete from public.policy_violations where receipt_id = $1 and user_id = $2`,
        [receiptId, userId]
      );
    });
    return [];
  }

  const effectiveDate =
    toIsoDateString(receipt.transaction_date) ??
    toIsoDateString(receipt.created_at) ??
    new Date().toISOString().slice(0, 10);
  const weekRange = getIsoWeekRange(effectiveDate);
  const monthRange = getMonthRange(effectiveDate);

  // Fetch period receipts only if any active policy is weekly or monthly
  const needsPeriodReceipts = policies.some(
    (p) =>
      p.rule_type === "weekly_limit" ||
      p.rule_type === "monthly_limit" ||
      p.rule_type === "category_monthly_limit"
  );

  const periodReceipts = needsPeriodReceipts
    ? await withUserDb(userId, async (client) => {
        const minDate =
          weekRange.start < monthRange.start
            ? weekRange.start
            : monthRange.start;
        const maxDate =
          weekRange.end > monthRange.end ? weekRange.end : monthRange.end;

        const res = await client.query<Receipt>(
          `select id, total_amount, original_currency, converted_amount, reporting_currency, transaction_date, category, created_at
           from public.receipts
           where user_id = $1
             and is_duplicate_of is null
             and coalesce(transaction_date, created_at::date) between $2::date and $3::date`,
          [userId, minDate, maxDate]
        );
        return res.rows.map(normalizeReceiptRow);
      })
    : [];

  const amountCacheByCurrency = new Map<string, number | null>();
  const triggered: EvaluatedViolation[] = [];

  for (const policy of policies) {
    const curr = policy.currency.toUpperCase();
    if (!amountCacheByCurrency.has(curr)) {
      amountCacheByCurrency.set(
        curr,
        await resolveAmountInCurrency(receipt, curr)
      );
    }
    const receiptAmt = amountCacheByCurrency.get(curr) ?? null;

    let weeklyTotal = 0;
    let monthlyTotal = 0;
    let catMonthlyTotal = 0;

    if (
      policy.rule_type === "weekly_limit" ||
      policy.rule_type === "monthly_limit" ||
      policy.rule_type === "category_monthly_limit"
    ) {
      for (const peer of periodReceipts) {
        const peerDate =
          toIsoDateString(peer.transaction_date) ??
          toIsoDateString(peer.created_at) ??
          effectiveDate;
        const peerAmt =
          peer.id === receipt.id
            ? receiptAmt
            : await resolveAmountInCurrency(peer, curr);
        if (peerAmt === null) continue;

        if (peerDate >= weekRange.start && peerDate <= weekRange.end) {
          weeklyTotal += peerAmt;
        }
        if (peerDate >= monthRange.start && peerDate <= monthRange.end) {
          monthlyTotal += peerAmt;
          if (
            policy.category &&
            peer.category?.toLowerCase() === policy.category.toLowerCase()
          ) {
            catMonthlyTotal += peerAmt;
          }
        }
      }
    }

    const violation = evaluatePolicyAgainstData({
      policy,
      receipt,
      lineItems,
      receiptAmountInPolicyCurrency: receiptAmt,
      weeklyTotalInPolicyCurrency: weeklyTotal,
      monthlyTotalInPolicyCurrency: monthlyTotal,
      categoryMonthlyTotalInPolicyCurrency: catMonthlyTotal,
    });

    if (violation) {
      triggered.push(violation);
    }
  }

  const savedViolations = await withUserDb(userId, async (client) => {
    const triggeredPolicyIds = triggered.map((v) => v.policy_id);

    if (triggeredPolicyIds.length === 0) {
      await client.query(
        `delete from public.policy_violations where receipt_id = $1 and user_id = $2`,
        [receiptId, userId]
      );
    } else {
      await client.query(
        `delete from public.policy_violations
         where receipt_id = $1 and user_id = $2 and not (policy_id = any($3::uuid[]))`,
        [receiptId, userId, triggeredPolicyIds]
      );
    }

    for (const v of triggered) {
      await client.query(
        `insert into public.policy_violations
         (policy_id, receipt_id, user_id, policy_name, violated_condition, actual_amount, allowed_limit, exceeded_amount, currency)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         on conflict (policy_id, receipt_id)
         do update set
           policy_name = excluded.policy_name,
           violated_condition = excluded.violated_condition,
           actual_amount = excluded.actual_amount,
           allowed_limit = excluded.allowed_limit,
           exceeded_amount = excluded.exceeded_amount,
           currency = excluded.currency`,
        [
          v.policy_id,
          receiptId,
          userId,
          v.policy_name,
          v.violated_condition,
          v.actual_amount,
          v.allowed_limit,
          v.exceeded_amount,
          v.currency,
        ]
      );
    }

    if (options?.writeLog) {
      await client.query(
        `insert into public.processing_logs (receipt_id, user_id, stage, status, message, metadata)
         values ($1, $2, 'policy_check', $3, $4, $5::jsonb)`,
        [
          receiptId,
          userId,
          triggered.length > 0 ? "warning" : "succeeded",
          triggered.length > 0
            ? `Triggered ${triggered.length} spending policy violation(s).`
            : "Complies with all active spending policies.",
          JSON.stringify({
            violatedPolicies: triggered.map((v) => v.policy_name),
          }),
        ]
      );
    }

    const res = await client.query<PolicyViolation>(
      `select * from public.policy_violations
       where receipt_id = $1 and user_id = $2
       order by created_at desc`,
      [receiptId, userId]
    );
    return res.rows.map((row) => ({
      ...row,
      actual_amount:
        row.actual_amount !== null ? Number(row.actual_amount) : null,
      allowed_limit:
        row.allowed_limit !== null ? Number(row.allowed_limit) : null,
      exceeded_amount:
        row.exceeded_amount !== null ? Number(row.exceeded_amount) : null,
    }));
  });

  return savedViolations;
}

export async function evaluateAllUserReceipts(
  userId: string
): Promise<{ evaluatedReceipts: number; totalViolations: number }> {
  const receiptIds = await withUserDb(userId, async (client) => {
    const res = await client.query<{ id: string }>(
      `select id from public.receipts where user_id = $1`,
      [userId]
    );
    return res.rows.map((r) => r.id);
  });

  let totalViolations = 0;
  for (const id of receiptIds) {
    const v = await evaluateReceiptPolicies(userId, id);
    totalViolations += v.length;
  }

  return {
    evaluatedReceipts: receiptIds.length,
    totalViolations,
  };
}
