import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { withUserDb } from "@/lib/db";
import { isBackendConfigured } from "@/lib/env";
import { evaluateAllUserReceipts } from "@/lib/policies/evaluator";
import { isValidIsoCurrency } from "@/lib/receipts/validation";
import { EXPENSE_CATEGORIES } from "@/lib/utils";
import type { SpendingPolicy } from "@/types/database";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const updatePolicySchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  category: z
    .string()
    .trim()
    .refine(
      (val) =>
        EXPENSE_CATEGORIES.includes(
          val as (typeof EXPENSE_CATEGORIES)[number]
        ),
      "Invalid category"
    )
    .nullable()
    .optional(),
  threshold_amount: z.number().finite().nonnegative().nullable().optional(),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .refine((c) => isValidIsoCurrency(c), "Invalid currency code")
    .optional(),
  prohibited_keywords: z.array(z.string().trim().min(1)).optional(),
  is_active: z.boolean().optional(),
});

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

  const { id } = await context.params;
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json({ error: "Invalid policy ID" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = updatePolicySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Validation failed" },
      { status: 400 }
    );
  }

  const setClauses: string[] = [];
  const values: unknown[] = [];

  if (parsed.data.name !== undefined) {
    values.push(parsed.data.name);
    setClauses.push(`name = $${values.length}`);
  }
  if (parsed.data.category !== undefined) {
    values.push(parsed.data.category);
    setClauses.push(`category = $${values.length}`);
  }
  if (parsed.data.threshold_amount !== undefined) {
    values.push(parsed.data.threshold_amount);
    setClauses.push(`threshold_amount = $${values.length}`);
  }
  if (parsed.data.currency !== undefined) {
    values.push(parsed.data.currency);
    setClauses.push(`currency = $${values.length}`);
  }
  if (parsed.data.prohibited_keywords !== undefined) {
    values.push(parsed.data.prohibited_keywords);
    setClauses.push(`prohibited_keywords = $${values.length}::text[]`);
  }
  if (parsed.data.is_active !== undefined) {
    values.push(parsed.data.is_active);
    setClauses.push(`is_active = $${values.length}`);
  }

  if (setClauses.length === 0) {
    return NextResponse.json(
      { error: "No valid fields provided" },
      { status: 400 }
    );
  }

  values.push(id, user.id);

  const updated = await withUserDb(user.id, async (client) => {
    const res = await client.query<SpendingPolicy>(
      `update public.spending_policies
       set ${setClauses.join(", ")}
       where id = $${values.length - 1} and user_id = $${values.length}
       returning *`,
      values
    );
    return res.rows[0] ?? null;
  });

  if (!updated) {
    return NextResponse.json({ error: "Policy not found" }, { status: 404 });
  }

  const evaluation = await evaluateAllUserReceipts(user.id);

  return NextResponse.json({
    policy: {
      ...updated,
      threshold_amount:
        updated.threshold_amount !== null
          ? Number(updated.threshold_amount)
          : null,
    },
    evaluation,
  });
}

export async function DELETE(
  _request: Request,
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

  const { id } = await context.params;
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json({ error: "Invalid policy ID" }, { status: 400 });
  }

  const deleted = await withUserDb(user.id, async (client) => {
    const res = await client.query<{ id: string }>(
      `delete from public.spending_policies
       where id = $1 and user_id = $2
       returning id`,
      [id, user.id]
    );
    return res.rows[0] ?? null;
  });

  if (!deleted) {
    return NextResponse.json({ error: "Policy not found" }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}
