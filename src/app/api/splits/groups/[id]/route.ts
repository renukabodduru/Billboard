import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { withUserDb } from "@/lib/db";
import { isBackendConfigured } from "@/lib/env";
import { getGroupLedger } from "@/lib/splits/queries";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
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
    return NextResponse.json({ error: "Invalid group ID" }, { status: 400 });
  }

  const ledger = await getGroupLedger(user.id, id);
  if (!ledger) {
    return NextResponse.json({ error: "Group not found" }, { status: 404 });
  }

  return NextResponse.json(ledger);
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
    return NextResponse.json({ error: "Invalid group ID" }, { status: 400 });
  }

  const deleted = await withUserDb(user.id, async (client) => {
    const res = await client.query<{ id: string }>(
      `delete from public.expense_groups
       where id = $1 and owner_id = $2
       returning id`,
      [id, user.id]
    );
    return res.rows[0] ?? null;
  });

  if (!deleted) {
    return NextResponse.json(
      { error: "Group not found or insufficient permissions" },
      { status: 404 }
    );
  }

  return NextResponse.json({ ok: true });
}
