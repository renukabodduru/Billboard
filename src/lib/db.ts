import { Pool, types, type PoolClient, type QueryResultRow } from "pg";
import { getDatabaseUrl } from "@/lib/env";

// Preserve PostgreSQL DATE (OID 1082) as literal "YYYY-MM-DD" strings so
// local timezone offsets or Date.toString() never corrupt calendar dates.
types.setTypeParser(1082, (value: string) => value);

const globalForPg = globalThis as unknown as {
  ledgerLensPgPool?: Pool;
};

export function getPool(): Pool {
  if (!globalForPg.ledgerLensPgPool) {
    const connectionString = getDatabaseUrl();
    const isLocal =
      connectionString.includes("localhost") ||
      connectionString.includes("127.0.0.1");

    globalForPg.ledgerLensPgPool = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      ssl: isLocal ? undefined : { rejectUnauthorized: false },
    });
  }
  return globalForPg.ledgerLensPgPool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = []
): Promise<T[]> {
  const pool = getPool();
  const result = await pool.query<T>(text, params);
  return result.rows;
}

export async function queryOne<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = []
): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}

export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Runs queries inside a PostgreSQL transaction with `app.current_user_id` set,
 * activating database-level Row Level Security policies in addition to explicit
 * parameterized user_id filters.
 */
export async function withUserDb<T>(
  userId: string,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  return withTransaction(async (client) => {
    await client.query("SELECT set_config('app.current_user_id', $1, true)", [
      userId,
    ]);
    return fn(client);
  });
}

export function formatDbErrorMessage(
  error: unknown,
  fallback: string
): string {
  const err = error as { code?: string; message?: string } | null;
  if (err?.code === "ENOTFOUND") {
    return "Cannot resolve Neon database host (DNS ENOTFOUND). Switch your Windows DNS to 8.8.8.8 or 1.1.1.1 and try again.";
  }
  if (err?.code === "42P01") {
    return "Database tables are missing. Run `npm run db:migrate` against Neon first.";
  }
  if (err?.code === "ETIMEDOUT" || err?.code === "ECONNREFUSED") {
    return "Could not connect to Neon PostgreSQL (network timeout/refused).";
  }
  return fallback;
}
