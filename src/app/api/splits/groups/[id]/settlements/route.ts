import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { withUserDb } from "@/lib/db";
import { isBackendConfigured } from "@/lib/env";
import type { ExpenseGroup, Settlement } from "@/types/database";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const recordSettlementSchema = z.object({
  from_member_id: z.string().uuid(),
  to_member_id: z.string().uuid(),
  amount: z.number().finite().positive("Amount must be positive"),
});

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

  const parsed = recordSettlementSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid settlement" },
      { status: 400 }
    );
  }

  const { from_member_id, to_member_id, amount } = parsed.data;
  if (from_member_id === to_member_id) {
    return NextResponse.json(
      { error: "Payer and recipient cannot be the same participant." },
      { status: 400 }
    );
  }

  const settlement = await withUserDb(user.id, async (client) => {
    const groupRes = await client.query<ExpenseGroup>(
      `select * from public.expense_groups where id = $1 and owner_id = $2`,
      [groupId, user.id]
    );
    const group = groupRes.rows[0];
    if (!group) return null;

    const membersRes = await client.query<{ id: string }>(
      `select id from public.group_members
       where group_id = $1 and id = any($2::uuid[])`,
      [groupId, [from_member_id, to_member_id]]
    );
    if (membersRes.rows.length !== 2) {
      return { error: "Both participants must belong to this group." as const };
    }

    const res = await client.query<Settlement>(
      `insert into public.settlements
       (group_id, from_member_id, to_member_id, amount, currency, status, settled_at)
       values ($1, $2, $3, $4, $5, 'recorded', now())
       returning *`,
      [
        groupId,
        from_member_id,
        to_member_id,
        Math.round(amount * 100) / 100,
        group.default_currency,
      ]
    );
    return { row: res.rows[0] };
  });

  if (!settlement) {
    return NextResponse.json(
      { error: "Group not found or insufficient permissions" },
      { status: 404 }
    );
  }
  if ("error" in settlement) {
    return NextResponse.json({ error: settlement.error }, { status: 400 });
  }

  return NextResponse.json(
    {
      settlement: {
        ...settlement.row,
        amount: Number(settlement.row.amount),
      },
    },
    { status: 201 }
  );
}
