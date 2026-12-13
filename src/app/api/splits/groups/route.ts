import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { withUserDb } from "@/lib/db";
import { isBackendConfigured } from "@/lib/env";
import { isValidIsoCurrency } from "@/lib/receipts/validation";
import { listUserGroups } from "@/lib/splits/queries";
import type { ExpenseGroup } from "@/types/database";

const createGroupSchema = z.object({
  name: z.string().trim().min(2, "Group name is required").max(100),
  description: z.string().trim().max(400).nullable().optional(),
  default_currency: z
    .string()
    .trim()
    .toUpperCase()
    .refine((c) => isValidIsoCurrency(c), "Invalid currency code")
    .default("USD"),
  participants: z
    .array(
      z.object({
        display_name: z.string().trim().min(1).max(80),
        email: z.string().trim().email().nullable().optional(),
      })
    )
    .max(30)
    .optional()
    .default([]),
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

  const groups = await listUserGroups(user.id);
  return NextResponse.json({ groups });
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

  const parsed = createGroupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid group input" },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const ownerDisplayName =
    user.profile.full_name || user.email.split("@")[0] || "You";

  const created = await withUserDb(user.id, async (client) => {
    const groupRes = await client.query<ExpenseGroup>(
      `insert into public.expense_groups (owner_id, name, description, default_currency)
       values ($1, $2, $3, $4)
       returning *`,
      [
        user.id,
        data.name,
        data.description || null,
        data.default_currency,
      ]
    );
    const group = groupRes.rows[0];

    // Add owner as first participant
    await client.query(
      `insert into public.group_members (group_id, user_id, display_name, email, role)
       values ($1, $2, $3, $4, 'owner')`,
      [group.id, user.id, ownerDisplayName, user.email]
    );

    // Add additional participants
    for (const p of data.participants) {
      if (
        p.email &&
        p.email.toLowerCase() === user.email.toLowerCase()
      ) {
        continue;
      }
      await client.query(
        `insert into public.group_members (group_id, display_name, email, role)
         values ($1, $2, $3, 'member')`,
        [group.id, p.display_name, p.email ?? null]
      );
    }

    return group;
  });

  return NextResponse.json({ group: created }, { status: 201 });
}
