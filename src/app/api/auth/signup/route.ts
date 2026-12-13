import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { isBackendConfigured } from "@/lib/env";
import { formatDbErrorMessage, queryOne, withTransaction } from "@/lib/db";
import { setSessionCookie, signSessionToken } from "@/lib/auth";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { SUPPORTED_CURRENCIES } from "@/lib/utils";

const allowedCurrencyCodes = SUPPORTED_CURRENCIES.map((c) => c.code);

const signupSchema = z.object({
  fullName: z.string().trim().min(1, "Full name is required").max(100),
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters long")
    .max(128),
  preferredCurrency: z
    .string()
    .trim()
    .toUpperCase()
    .refine(
      (code) =>
        allowedCurrencyCodes.includes(
          code as (typeof allowedCurrencyCodes)[number]
        ),
      "Unsupported currency"
    )
    .default("USD"),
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

  const parsed = signupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid signup input" },
      { status: 400 }
    );
  }

  const { fullName, email, password, preferredCurrency } = parsed.data;
  const ip = getClientIp(request);
  const rate = checkRateLimit({
    key: `signup:${ip}`,
    limit: 10,
    windowMs: 15 * 60 * 1000,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      {
        error: `Too many signup attempts. Try again in ${rate.retryAfterSeconds} seconds.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(rate.retryAfterSeconds) },
      }
    );
  }

  try {
    const existing = await queryOne<{ id: string }>(
      `select id from public.users where lower(email) = lower($1)`,
      [email]
    );
    if (existing) {
      return NextResponse.json(
        { error: "An account with this email already exists." },
        { status: 409 }
      );
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const createdUser = await withTransaction(async (client) => {
      const userRes = await client.query<{
        id: string;
        email: string;
        token_version: number;
      }>(
        `insert into public.users (email, password_hash)
         values ($1, $2)
         returning id, email, token_version`,
        [email, passwordHash]
      );

      const user = userRes.rows[0];

      await client.query(
        `insert into public.profiles (id, email, full_name, preferred_currency)
         values ($1, $2, $3, $4)`,
        [user.id, email, fullName, preferredCurrency]
      );

      return user;
    });

    const token = await signSessionToken({
      userId: createdUser.id,
      email: createdUser.email,
      tokenVersion: createdUser.token_version,
    });
    await setSessionCookie(token);

    return NextResponse.json(
      {
        user: {
          id: createdUser.id,
          email: createdUser.email,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Signup error:", error);
    return NextResponse.json(
      {
        error: formatDbErrorMessage(
          error,
          "Unable to create account. Please check your database connection."
        ),
      },
      { status: 500 }
    );
  }
}
