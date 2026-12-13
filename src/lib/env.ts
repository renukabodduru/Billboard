export function isDatabaseConfigured(): boolean {
  const url = process.env.DATABASE_URL;
  return Boolean(
    url &&
      url.startsWith("postgres") &&
      !url.includes("user:password@ep-your-endpoint")
  );
}

export function isAuthConfigured(): boolean {
  const secret = process.env.AUTH_SECRET;
  return Boolean(
    secret &&
      secret.length >= 16 &&
      !secret.includes("replace-with-a-random")
  );
}

export function isBackendConfigured(): boolean {
  return isDatabaseConfigured() && isAuthConfigured();
}

export function getDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("Missing DATABASE_URL environment variable.");
  }
  return url;
}

export function getAuthSecret(): Uint8Array {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error(
      "Missing or too-short AUTH_SECRET environment variable (minimum 16 characters)."
    );
  }
  return new TextEncoder().encode(secret);
}

export function getAppUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
}
