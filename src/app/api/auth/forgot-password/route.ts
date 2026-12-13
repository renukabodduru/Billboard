import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getAppUrl, isBackendConfigured } from "@/lib/env";
import { query, queryOne } from "@/lib/db";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

const forgotSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
});

async function sendResetEmail(to: string, resetUrl: string): Promise<boolean> {
  const resendKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM || "LedgerLens <no-reply@ledgerlens.local>";

  if (!resendKey) {
    if (process.env.NODE_ENV !== "production") {
      console.info(
        `[LedgerLens Password Reset] Reset link for ${to}: ${resetUrl}`
      );
    }
    return false;
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to,
      subject: "Reset your LedgerLens password",
      html: `<p>Click the link below to reset your LedgerLens password (expires in 30 minutes):</p><p><a href="${resetUrl}">${resetUrl}</a></p>`,
    }),
  });

  return res.ok;
}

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

  const parsed = forgotSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid email" },
      { status: 400 }
    );
  }

  const { email } = parsed.data;
  const ip = getClientIp(request);
  const rate = checkRateLimit({
    key: `forgot:${ip}:${email}`,
    limit: 5,
    windowMs: 15 * 60 * 1000,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      {
        error: `Too many reset requests. Please try again in ${rate.retryAfterSeconds} seconds.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(rate.retryAfterSeconds) },
      }
    );
  }

  try {
    const user = await queryOne<{ id: string; email: string }>(
      `select id, email from public.users where lower(email) = lower($1)`,
      [email]
    );

    if (user) {
      const rawToken = crypto.randomBytes(32).toString("hex");
      const tokenHash = crypto
        .createHash("sha256")
        .update(rawToken)
        .digest("hex");

      await query(
        `insert into public.password_reset_tokens (user_id, token_hash, expires_at)
         values ($1, $2, now() + interval '30 minutes')`,
        [user.id, tokenHash]
      );

      const resetUrl = `${getAppUrl()}/reset-password?token=${rawToken}`;
      await sendResetEmail(user.email, resetUrl);
    }

    // Always return generic success to prevent account enumeration
    return NextResponse.json({
      ok: true,
      message:
        "If an account exists for that email, a password reset link has been issued.",
    });
  } catch (error) {
    console.error("Forgot password error:", error);
    return NextResponse.json(
      { error: "Unable to process password reset request." },
      { status: 500 }
    );
  }
}
