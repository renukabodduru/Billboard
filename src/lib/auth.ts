import { cookies } from "next/headers";
import { isBackendConfigured } from "@/lib/env";
import { queryOne } from "@/lib/db";
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  signSessionToken,
  verifySessionToken,
  type SessionPayload,
} from "@/lib/session-token";
import type { Profile } from "@/types/database";

export { SESSION_COOKIE_NAME, signSessionToken, verifySessionToken };
export type { SessionPayload };

export interface AuthenticatedUser {
  id: string;
  email: string;
  profile: Profile;
}

export async function setSessionCookie(token: string): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

export async function getCurrentUser(): Promise<AuthenticatedUser | null> {
  if (!isBackendConfigured()) {
    return null;
  }

  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) {
    return null;
  }

  const session = await verifySessionToken(token);
  if (!session) {
    return null;
  }

  const row = await queryOne<
    Profile & { user_email: string; token_version: number }
  >(
    `select p.*, u.email as user_email, u.token_version
     from public.users u
     join public.profiles p on p.id = u.id
     where u.id = $1`,
    [session.userId]
  );

  if (!row || row.token_version !== session.tokenVersion) {
    return null;
  }

  const { user_email, token_version: _tv, ...profile } = row;
  void _tv;
  return {
    id: row.id,
    email: user_email,
    profile: {
      ...profile,
      monthly_budget:
        profile.monthly_budget !== null ? Number(profile.monthly_budget) : null,
    },
  };
}
