import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { isBackendConfigured } from "@/lib/env";
import { withUserDb } from "@/lib/db";
import { reconvertUserReceipts } from "@/lib/fx/reconvert";
import { SUPPORTED_CURRENCIES } from "@/lib/utils";
import type { Profile } from "@/types/database";

const allowedCurrencyCodes = SUPPORTED_CURRENCIES.map((c) => c.code);

const updateProfileSchema = z.object({
  full_name: z
    .string()
    .trim()
    .min(1, "Full name cannot be empty")
    .max(100, "Full name must be 100 characters or fewer")
    .optional(),
  preferred_currency: z
    .string()
    .trim()
    .toUpperCase()
    .refine(
      (code) =>
        allowedCurrencyCodes.includes(
          code as (typeof allowedCurrencyCodes)[number]
        ),
      "Unsupported reporting currency"
    )
    .optional(),
  monthly_budget: z
    .number()
    .nonnegative("Monthly budget must be 0 or greater")
    .max(1_000_000_000, "Monthly budget exceeds limit")
    .nullable()
    .optional(),
});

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

  return NextResponse.json({ profile: user.profile });
}

export async function PATCH(request: Request) {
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

  const parsed = updateProfileSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Validation failed" },
      { status: 400 }
    );
  }

  const setClauses: string[] = [];
  const values: unknown[] = [];

  if (parsed.data.full_name !== undefined) {
    values.push(parsed.data.full_name);
    setClauses.push(`full_name = $${values.length}`);
  }
  if (parsed.data.preferred_currency !== undefined) {
    values.push(parsed.data.preferred_currency);
    setClauses.push(`preferred_currency = $${values.length}`);
  }
  if (parsed.data.monthly_budget !== undefined) {
    values.push(parsed.data.monthly_budget);
    setClauses.push(`monthly_budget = $${values.length}`);
  }

  if (setClauses.length === 0) {
    return NextResponse.json(
      { error: "No valid fields provided for update" },
      { status: 400 }
    );
  }

  values.push(user.id);
  const idParam = `$${values.length}`;

  const updated = await withUserDb(user.id, async (client) => {
    const res = await client.query<Profile>(
      `update public.profiles
       set ${setClauses.join(", ")}
       where id = ${idParam}
       returning *`,
      values
    );
    return res.rows[0] ?? null;
  });

  if (!updated) {
    return NextResponse.json({ error: "Profile not found" }, { status: 404 });
  }

  let reconversion = null;
  if (
    parsed.data.preferred_currency !== undefined &&
    parsed.data.preferred_currency !== user.profile.preferred_currency
  ) {
    reconversion = await reconvertUserReceipts(
      user.id,
      parsed.data.preferred_currency
    );
  }

  return NextResponse.json({
    profile: {
      ...updated,
      monthly_budget:
        updated.monthly_budget !== null ? Number(updated.monthly_budget) : null,
    },
    reconversion,
  });
}
