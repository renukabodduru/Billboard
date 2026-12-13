import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { withUserDb } from "@/lib/db";
import { isBackendConfigured } from "@/lib/env";
import { evaluateAllUserReceipts } from "@/lib/policies/evaluator";
import { isValidIsoCurrency } from "@/lib/receipts/validation";
import { EXPENSE_CATEGORIES, toIsoDateString } from "@/lib/utils";
import type { PolicyViolation, SpendingPolicy } from "@/types/database";

const createPolicySchema = z
  .object({
    name: z.string().trim().min(2, "Policy name is required").max(120),
    rule_type: z.enum([
      "max_transaction",
      "category_max_transaction",
      "weekly_limit",
      "monthly_limit",
      "category_monthly_limit",
      "prohibited_keyword",
    ]),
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
    threshold_amount: z
      .number()
      .finite()
      .nonnegative("Limit must be 0 or greater")
      .nullable()
      .optional(),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .refine((c) => isValidIsoCurrency(c), "Invalid 3-letter currency code")
      .default("USD"),
    prohibited_keywords: z.array(z.string().trim().min(1)).optional().default([]),
    is_active: z.boolean().optional().default(true),
  })
  .superRefine((data, ctx) => {
    if (
      (data.rule_type === "category_max_transaction" ||
        data.rule_type === "category_monthly_limit") &&
      !data.category
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Category is required for category-specific policies.",
        path: ["category"],
      });
    }
    if (
      data.rule_type !== "prohibited_keyword" &&
      (data.threshold_amount === null || data.threshold_amount === undefined)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Threshold amount is required for limit policies.",
        path: ["threshold_amount"],
      });
    }
    if (
      data.rule_type === "prohibited_keyword" &&
      (!data.prohibited_keywords || data.prohibited_keywords.length === 0)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide at least one prohibited keyword.",
        path: ["prohibited_keywords"],
      });
    }
  });

export interface PolicyViolationWithReceipt extends PolicyViolation {
  merchant_name: string | null;
  transaction_date: string | null;
  file_name: string;
}

export async function listPoliciesAndViolations(userId: string): Promise<{
  policies: SpendingPolicy[];
  violations: PolicyViolationWithReceipt[];
}> {
  return withUserDb(userId, async (client) => {
    const policiesRes = await client.query<SpendingPolicy>(
      `select * from public.spending_policies
       where user_id = $1
       order by created_at desc`,
      [userId]
    );
    const violationsRes = await client.query<PolicyViolationWithReceipt>(
      `select v.*,
              r.merchant_name,
              r.transaction_date::text,
              r.file_name
       from public.policy_violations v
       join public.receipts r on r.id = v.receipt_id
       where v.user_id = $1
       order by case when v.status = 'open' then 0 else 1 end, v.created_at desc`,
      [userId]
    );

    return {
      policies: policiesRes.rows.map((p) => ({
        ...p,
        threshold_amount:
          p.threshold_amount !== null ? Number(p.threshold_amount) : null,
      })),
      violations: violationsRes.rows.map((v) => ({
        ...v,
        actual_amount:
          v.actual_amount !== null ? Number(v.actual_amount) : null,
        allowed_limit:
          v.allowed_limit !== null ? Number(v.allowed_limit) : null,
        exceeded_amount:
          v.exceeded_amount !== null ? Number(v.exceeded_amount) : null,
        transaction_date: toIsoDateString(v.transaction_date),
      })),
    };
  });
}

export async function GET() {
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

  const data = await listPoliciesAndViolations(user.id);
  return NextResponse.json(data);
}

export async function POST(request: Request) {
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

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createPolicySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid policy input" },
      { status: 400 }
    );
  }

  const p = parsed.data;
  const created = await withUserDb(user.id, async (client) => {
    const res = await client.query<SpendingPolicy>(
      `insert into public.spending_policies
       (user_id, name, rule_type, category, threshold_amount, currency, prohibited_keywords, is_active)
       values ($1, $2, $3, $4, $5, $6, $7::text[], $8)
       returning *`,
      [
        user.id,
        p.name,
        p.rule_type,
        p.category ?? null,
        p.threshold_amount ?? null,
        p.currency,
        p.prohibited_keywords,
        p.is_active,
      ]
    );
    return res.rows[0];
  });

  const evaluation = await evaluateAllUserReceipts(user.id);

  return NextResponse.json(
    {
      policy: {
        ...created,
        threshold_amount:
          created.threshold_amount !== null
            ? Number(created.threshold_amount)
            : null,
      },
      evaluation,
    },
    { status: 201 }
  );
}
