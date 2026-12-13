import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { withUserDb } from "@/lib/db";
import { isBackendConfigured } from "@/lib/env";
import type { GroupMember } from "@/types/database";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const addMemberSchema = z.object({
  display_name: z.string().trim().min(1, "Participant name is required").max(80),
  email: z.string().trim().email("Enter a valid email").nullable().optional(),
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

  const parsed = addMemberSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid participant input" },
      { status: 400 }
    );
  }

  const member = await withUserDb(user.id, async (client) => {
    const ownerCheck = await client.query<{ id: string }>(
      `select id from public.expense_groups where id = $1 and owner_id = $2`,
      [groupId, user.id]
    );
    if (!ownerCheck.rows[0]) return null;

    const res = await client.query<GroupMember>(
      `insert into public.group_members (group_id, display_name, email, role)
       values ($1, $2, $3, 'member')
       returning *`,
      [groupId, parsed.data.display_name, parsed.data.email ?? null]
    );
    return res.rows[0];
  });

  if (!member) {
    return NextResponse.json(
      { error: "Group not found or insufficient permissions" },
      { status: 404 }
    );
  }

  return NextResponse.json({ member }, { status: 201 });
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
  const memberId = searchParams.get("memberId") || "";

  if (!UUID_REGEX.test(groupId) || !UUID_REGEX.test(memberId)) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  const outcome = await withUserDb(user.id, async (client) => {
    const ownerCheck = await client.query<{ id: string }>(
      `select id from public.expense_groups where id = $1 and owner_id = $2`,
      [groupId, user.id]
    );
    if (!ownerCheck.rows[0]) return { status: 404 as const };

    const target = await client.query<{ role: string }>(
      `select role from public.group_members where id = $1 and group_id = $2`,
      [memberId, groupId]
    );
    if (!target.rows[0]) return { status: 404 as const };
    if (target.rows[0].role === "owner") {
      return { status: 409 as const, error: "Cannot remove the group owner." };
    }

    const referenced = await client.query<{ id: string }>(
      `select id from public.expense_splits
       where group_id = $1
         and (
           paid_by_member_id = $2
           or exists (
             select 1 from jsonb_array_elements(shares) elem
             where elem ->> 'member_id' = $2::text
           )
           or exists (
             select 1 from jsonb_array_elements(coalesce(payers, '[]'::jsonb)) pe
             where pe ->> 'member_id' = $2::text
           )
         )
       limit 1`,
      [groupId, memberId]
    );
    if (referenced.rows[0]) {
      return {
        status: 409 as const,
        error: "Cannot remove a participant who is part of existing splits.",
      };
    }

    await client.query(
      `delete from public.group_members where id = $1 and group_id = $2`,
      [memberId, groupId]
    );
    return { status: 200 as const };
  });

  if (outcome.status !== 200) {
    return NextResponse.json(
      { error: outcome.error || "Member not found" },
      { status: outcome.status }
    );
  }

  return NextResponse.json({ ok: true });
}
