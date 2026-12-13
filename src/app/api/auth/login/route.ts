import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { isBackendConfigured } from "@/lib/env";
import { formatDbErrorMessage, queryOne } from "@/lib/db";
import { setSessionCookie, signSessionToken } from "@/lib/auth";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z.string().min(1, "Password is required"),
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

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid credentials" },
      { status: 400 }
    );
  }

  const { email, password } = parsed.data;
  const ip = getClientIp(request);
  const rate = checkRateLimit({
    key: `login:${ip}:${email}`,
    limit: 15,
    windowMs: 5 * 60 * 1000,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      {
        error: `Too many sign-in attempts. Please wait ${rate.retryAfterSeconds} seconds and try again.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(rate.retryAfterSeconds) },
      }
    );
  }

  try {
    const user = await queryOne<{
      id: string;
      email: string;
      password_hash: string;
      token_version: number;
    }>(
      `select id, email, password_hash, token_version
       from public.users
       where lower(email) = lower($1)`,
      [email]
    );

    if (!user) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 }
      );
    }

    const passwordValid = await bcrypt.compare(password, user.password_hash);
    if (!passwordValid) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 }
      );
    }

    const token = await signSessionToken({
      userId: user.id,
      email: user.email,
      tokenVersion: user.token_version,
    });
    await setSessionCookie(token);

    return NextResponse.json({
      user: {
        id: user.id,
        email: user.email,
      },
    });
  } catch (error) {
    console.error("Login error:", error);
    return NextResponse.json(
      {
        error: formatDbErrorMessage(
          error,
          "Unable to sign in. Please check your database connection."
        ),
      },
      { status: 500 }
    );
  }
}
