import crypto from "node:crypto";
import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { isBackendConfigured } from "@/lib/env";
import { withTransaction } from "@/lib/db";
import { setSessionCookie, signSessionToken } from "@/lib/auth";

const resetSchema = z.object({
  token: z.string().trim().min(32, "Invalid or missing reset token"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters long")
    .max(128),
});

export async function POST(request: Request) {
  if (!isBackendConfigured()) {
    return NextResponse.json(
      { error: "Neon DATABASE_URL and AUTH_SECRET are not configured yet." },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = resetSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid reset input" },
      { status: 400 }
    );
  }

  const { token, password } = parsed.data;
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");

  try {
    const updatedUser = await withTransaction(async (client) => {
      const tokenRes = await client.query<{
        id: string;
        user_id: string;
      }>(
        `select id, user_id
         from public.password_reset_tokens
         where token_hash = $1
           and used_at is null
           and expires_at > now()
         for update`,
        [tokenHash]
      );

      const resetRow = tokenRes.rows[0];
      if (!resetRow) {
        return null;
      }

      const passwordHash = await bcrypt.hash(password, 12);

      const userRes = await client.query<{
        id: string;
        email: string;
        token_version: number;
      }>(
        `update public.users
         set password_hash = $1,
             token_version = token_version + 1
         where id = $2
         returning id, email, token_version`,
        [passwordHash, resetRow.user_id]
      );

      await client.query(
        `update public.password_reset_tokens
         set used_at = now()
         where id = $1`,
        [resetRow.id]
      );

      return userRes.rows[0] ?? null;
    });

    if (!updatedUser) {
      return NextResponse.json(
        { error: "This reset link is invalid or has expired." },
        { status: 400 }
      );
    }

    const sessionToken = await signSessionToken({
      userId: updatedUser.id,
      email: updatedUser.email,
      tokenVersion: updatedUser.token_version,
    });
    await setSessionCookie(sessionToken);

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Reset password error:", error);
    return NextResponse.json(
      { error: "Unable to reset password right now." },
      { status: 500 }
    );
  }
}
