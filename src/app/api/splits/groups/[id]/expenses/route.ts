import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { withUserDb } from "@/lib/db";
import { isBackendConfigured } from "@/lib/env";
import { convertReceiptCurrency } from "@/lib/fx/rates";
import {
  computeEqualShares,
  validateCustomShares,
  validatePayerContributions,
} from "@/lib/splits/settlements";
import type {
  ExpenseGroup,
  ExpenseSplit,
  GroupMember,
  SplitShare,
} from "@/types/database";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const splitAllocationSchema = z.object({
  member_id: z.string().uuid(),
  amount: z.number().finite().nonnegative(),
});

const createExpenseSchema = z.object({
  receipt_id: z.string().uuid().nullable().optional(),
  paid_by_member_id: z.string().uuid("Select who paid"),
  payers: z.array(splitAllocationSchema).optional(),
  description: z.string().trim().min(1, "Description is required").max(200),
  expense_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD date format")
    .optional(),
  total_amount: z.number().finite().positive("Amount must be greater than zero"),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  split_type: z.enum(["equal", "custom"]),
  participant_ids: z.array(z.string().uuid()).optional(),
  custom_shares: z.array(splitAllocationSchema).optional(),
});

const patchExpenseSchema = createExpenseSchema.extend({
  split_id: z.string().uuid("Invalid split ID"),
});

function scaleAllocationsToGroupCurrency(
  raw: Array<{ member_id: string; amount: number }>,
  conversionScale: number,
  effectiveTotal: number
): Array<{ member_id: string; amount: number }> {
  if (conversionScale === 1) return raw;
  const scaled = raw.map((s) => ({
    member_id: s.member_id,
    amount: Math.round(s.amount * conversionScale * 100) / 100,
  }));
  const sumScaled =
    Math.round(scaled.reduce((a, b) => a + b.amount, 0) * 100) / 100;
  const diff = Math.round((effectiveTotal - sumScaled) * 100) / 100;
  if (scaled.length > 0 && Math.abs(diff) <= 0.05) {
    scaled[0].amount = Math.round((scaled[0].amount + diff) * 100) / 100;
  }
  return scaled;
}

async function computeNormalizedSplitValues(params: {
  input: z.infer<typeof createExpenseSchema>;
  group: ExpenseGroup;
  members: GroupMember[];
}): Promise<
  | {
      ok: true;
      effectiveTotal: number;
      groupCurrency: string;
      expenseDate: string;
      primaryPayerId: string;
      payers: SplitShare[];
      shares: SplitShare[];
    }
  | { ok: false; error: string }
> {
  const { input, group, members } = params;
  const memberIds = new Set(members.map((m) => m.id));
  if (!memberIds.has(input.paid_by_member_id)) {
    return { ok: false, error: "Payer must belong to this group." };
  }

  const groupCurrency = group.default_currency.toUpperCase();
  const inputCurrency = (input.currency || groupCurrency).toUpperCase();
  const expenseDate = input.expense_date || new Date().toISOString().slice(0, 10);

  let effectiveTotal = Math.round(input.total_amount * 100) / 100;
  let conversionScale = 1;

  if (inputCurrency !== groupCurrency) {
    const fx = await convertReceiptCurrency({
      totalAmount: effectiveTotal,
      originalCurrency: inputCurrency,
      transactionDate: expenseDate,
      reportingCurrency: groupCurrency,
    });
    if (fx.convertedAmount === null || fx.exchangeRate === null) {
      return {
        ok: false,
        error: `Could not convert ${inputCurrency} to group currency ${groupCurrency}.`,
      };
    }
    conversionScale = fx.exchangeRate;
    effectiveTotal = fx.convertedAmount;
  }

  // Normalize payers (multi-payer optional; defaults to single payer)
  let payers: SplitShare[] = [
    { member_id: input.paid_by_member_id, amount: effectiveTotal },
  ];
  let primaryPayerId = input.paid_by_member_id;

  if (input.payers && input.payers.length > 0) {
    const nonZero = input.payers.filter((p) => p.amount > 0);
    const scaledPayers = scaleAllocationsToGroupCurrency(
      nonZero,
      conversionScale,
      effectiveTotal
    );
    const payerCheck = validatePayerContributions(
      effectiveTotal,
      scaledPayers,
      memberIds
    );
    if (!payerCheck.valid) {
      return { ok: false, error: payerCheck.error || "Invalid payer amounts." };
    }
    payers = payerCheck.normalized;
    const sorted = [...payers].sort((a, b) => b.amount - a.amount);
    primaryPayerId = sorted[0].member_id;
  }

  let shares: SplitShare[];
  if (input.split_type === "equal") {
    const targets =
      input.participant_ids && input.participant_ids.length > 0
        ? input.participant_ids
        : members.map((m) => m.id);

    for (const tid of targets) {
      if (!memberIds.has(tid)) {
        return {
          ok: false,
          error: "All split participants must belong to this group.",
        };
      }
    }
    shares = computeEqualShares(effectiveTotal, targets);
  } else {
    const scaledShares = scaleAllocationsToGroupCurrency(
      input.custom_shares ?? [],
      conversionScale,
      effectiveTotal
    );
    const check = validateCustomShares(effectiveTotal, scaledShares, memberIds);
    if (!check.valid) {
      return { ok: false, error: check.error || "Invalid custom shares." };
    }
    shares = check.normalized;
  }

  return {
    ok: true,
    effectiveTotal,
    groupCurrency,
    expenseDate,
    primaryPayerId,
    payers,
    shares,
  };
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isBackendConfigured()) {
    return NextResponse.json(
      { error: "Database is not configured" },
      { status: 503 }
    );
  }

  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id: groupId } = await context.params;
  if (!UUID_REGEX.test(groupId)) {
    return NextResponse.json({ error: "Invalid group ID" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createExpenseSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid split expense" },
      { status: 400 }
    );
  }

  const input = parsed.data;

  // Verify group access & members
  const groupData = await withUserDb(user.id, async (client) => {
    const groupRes = await client.query<ExpenseGroup>(
      `select g.*
       from public.expense_groups g
       where g.id = $1
         and (
           g.owner_id = $2
           or exists (
             select 1 from public.group_members gm
             where gm.group_id = g.id and gm.user_id = $2
           )
         )`,
      [groupId, user.id]
    );
    const group = groupRes.rows[0];
    if (!group) return null;

    const membersRes = await client.query<GroupMember>(
      `select * from public.group_members where group_id = $1`,
      [groupId]
    );

    if (input.receipt_id) {
      const receiptCheck = await client.query<{ id: string }>(
        `select id from public.receipts where id = $1 and user_id = $2`,
        [input.receipt_id, user.id]
      );
      if (!receiptCheck.rows[0]) {
        return { error: "Selected receipt not found." as const };
      }
    }

    return { group, members: membersRes.rows };
  });

  if (!groupData) {
    return NextResponse.json({ error: "Group not found" }, { status: 404 });
  }
  if ("error" in groupData) {
    return NextResponse.json({ error: groupData.error }, { status: 404 });
  }

  const { group, members } = groupData;
  const normalized = await computeNormalizedSplitValues({
    input,
    group,
    members,
  });
  if (!normalized.ok) {
    return NextResponse.json({ error: normalized.error }, { status: 400 });
  }

  const created = await withUserDb(user.id, async (client) => {
    const res = await client.query<ExpenseSplit>(
      `insert into public.expense_splits
       (group_id, receipt_id, created_by, paid_by_member_id, payers, description, expense_date, total_amount, currency, split_type, shares)
       values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11::jsonb)
       returning *`,
      [
        groupId,
        input.receipt_id ?? null,
        user.id,
        normalized.primaryPayerId,
        JSON.stringify(normalized.payers),
        input.description,
        normalized.expenseDate,
        normalized.effectiveTotal,
        normalized.groupCurrency,
        input.split_type,
        JSON.stringify(normalized.shares),
      ]
    );
    return res.rows[0];
  });

  return NextResponse.json(
    {
      split: {
        ...created,
        total_amount: Number(created.total_amount),
      },
    },
    { status: 201 }
  );
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isBackendConfigured()) {
    return NextResponse.json(
      { error: "Database is not configured" },
      { status: 503 }
    );
  }

  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id: groupId } = await context.params;
  if (!UUID_REGEX.test(groupId)) {
    return NextResponse.json({ error: "Invalid group ID" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = patchExpenseSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid split expense" },
      { status: 400 }
    );
  }

  const input = parsed.data;
  const groupData = await withUserDb(user.id, async (client) => {
    const groupRes = await client.query<ExpenseGroup>(
      `select g.*
       from public.expense_groups g
       where g.id = $1
         and (
           g.owner_id = $2
           or exists (
             select 1 from public.group_members gm
             where gm.group_id = g.id and gm.user_id = $2
           )
         )`,
      [groupId, user.id]
    );
    const group = groupRes.rows[0];
    if (!group) return null;

    const existingSplit = await client.query<{ id: string }>(
      `select id from public.expense_splits
       where id = $1 and group_id = $2
         and (created_by = $3 or $4 = $3)`,
      [input.split_id, groupId, user.id, group.owner_id]
    );
    if (!existingSplit.rows[0]) {
      return { error: "Split expense not found." as const };
    }

    if (input.receipt_id) {
      const receiptCheck = await client.query<{ id: string }>(
        `select id from public.receipts where id = $1 and user_id = $2`,
        [input.receipt_id, user.id]
      );
      if (!receiptCheck.rows[0]) {
        return { error: "Selected receipt not found." as const };
      }
    }

    const membersRes = await client.query<GroupMember>(
      `select * from public.group_members where group_id = $1`,
      [groupId]
    );

    return { group, members: membersRes.rows };
  });

  if (!groupData) {
    return NextResponse.json({ error: "Group not found" }, { status: 404 });
  }
  if ("error" in groupData) {
    return NextResponse.json({ error: groupData.error }, { status: 404 });
  }

  const normalized = await computeNormalizedSplitValues({
    input,
    group: groupData.group,
    members: groupData.members,
  });
  if (!normalized.ok) {
    return NextResponse.json({ error: normalized.error }, { status: 400 });
  }

  const updated = await withUserDb(user.id, async (client) => {
    const res = await client.query<ExpenseSplit>(
      `update public.expense_splits
       set receipt_id = $1,
           paid_by_member_id = $2,
           payers = $3::jsonb,
           description = $4,
           expense_date = $5,
           total_amount = $6,
           currency = $7,
           split_type = $8,
           shares = $9::jsonb
       where id = $10 and group_id = $11
       returning *`,
      [
        input.receipt_id ?? null,
        normalized.primaryPayerId,
        JSON.stringify(normalized.payers),
        input.description,
        normalized.expenseDate,
        normalized.effectiveTotal,
        normalized.groupCurrency,
        input.split_type,
        JSON.stringify(normalized.shares),
        input.split_id,
        groupId,
      ]
    );
    return res.rows[0];
  });

  return NextResponse.json({
    split: {
      ...updated,
      total_amount: Number(updated.total_amount),
    },
  });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isBackendConfigured()) {
    return NextResponse.json(
      { error: "Database is not configured" },
      { status: 503 }
    );
  }

  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id: groupId } = await context.params;
  const { searchParams } = new URL(request.url);
  const splitId = searchParams.get("splitId") || "";

  if (!UUID_REGEX.test(groupId) || !UUID_REGEX.test(splitId)) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  const deleted = await withUserDb(user.id, async (client) => {
    const res = await client.query<{ id: string }>(
      `delete from public.expense_splits s
       where s.id = $1
         and s.group_id = $2
         and (
           s.created_by = $3
           or exists (
             select 1 from public.expense_groups g
             where g.id = s.group_id and g.owner_id = $3
           )
         )
       returning s.id`,
      [splitId, groupId, user.id]
    );
    return res.rows[0] ?? null;
  });

  if (!deleted) {
    return NextResponse.json(
      { error: "Split expense not found" },
      { status: 404 }
    );
  }

  return NextResponse.json({ ok: true });
}
