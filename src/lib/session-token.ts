import { SignJWT, jwtVerify } from "jose";
import { getAuthSecret } from "@/lib/env";

export const SESSION_COOKIE_NAME = "ledgerlens_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

export interface SessionPayload {
  userId: string;
  email: string;
  tokenVersion: number;
}

export async function signSessionToken(
  payload: SessionPayload
): Promise<string> {
  const secret = getAuthSecret();
  return new SignJWT({
    email: payload.email,
    tv: payload.tokenVersion,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(payload.userId)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(secret);
}

export async function verifySessionToken(
  token: string
): Promise<SessionPayload | null> {
  try {
    const secret = getAuthSecret();
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ["HS256"],
    });

    if (
      typeof payload.sub !== "string" ||
      typeof payload.email !== "string" ||
      typeof payload.tv !== "number"
    ) {
      return null;
    }

    return {
      userId: payload.sub,
      email: payload.email,
      tokenVersion: payload.tv,
    };
  } catch {
    return null;
  }
}
