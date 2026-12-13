import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { withUserDb } from "@/lib/db";
import { isBackendConfigured } from "@/lib/env";

export async function POST() {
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

  const code = `LL-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

  const updated = await withUserDb(user.id, async (client) => {
    const res = await client.query<{
      telegram_link_code: string;
      telegram_link_expires_at: string;
    }>(
      `update public.profiles
       set telegram_link_code = $1,
           telegram_link_expires_at = now() + interval '10 minutes'
       where id = $2
       returning telegram_link_code, telegram_link_expires_at::text`,
      [code, user.id]
    );
    return res.rows[0];
  });

  return NextResponse.json({
    code: updated.telegram_link_code,
    expiresAt: updated.telegram_link_expires_at,
  });
}

export async function DELETE() {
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

  await withUserDb(user.id, async (client) => {
    await client.query(
      `update public.profiles
       set telegram_chat_id = null,
           telegram_username = null,
           telegram_link_code = null,
           telegram_link_expires_at = null
       where id = $1`,
      [user.id]
    );
  });

  return NextResponse.json({ ok: true });
}
