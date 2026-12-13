import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { withUserDb } from "@/lib/db";

const IS_SERVERLESS_RO_FS = Boolean(
  process.env.VERCEL ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.LAMBDA_TASK_ROOT
);

const STORAGE_ROOT = IS_SERVERLESS_RO_FS
  ? path.join(/*turbopackIgnore: true*/ os.tmpdir(), "ledgerlens-storage", "receipts")
  : path.join(/*turbopackIgnore: true*/ process.cwd(), "storage", "receipts");

export function computeSha256(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function sanitizeFileName(name: string): string {
  const base = path.basename(name).replace(/[^a-zA-Z0-9._-]/g, "_");
  return base.slice(0, 120) || "receipt";
}

export function buildReceiptStoragePath(params: {
  userId: string;
  receiptId: string;
  originalName: string;
}): string {
  const safeName = sanitizeFileName(params.originalName);
  const safeUser = sanitizeFileName(params.userId);
  const safeReceipt = sanitizeFileName(params.receiptId);
  return `${safeUser}/${safeReceipt}/${safeName}`;
}

function resolveInsideStorage(relativePath: string): string {
  const root = path.resolve(/*turbopackIgnore: true*/ STORAGE_ROOT);
  const resolved = path.resolve(/*turbopackIgnore: true*/ root, relativePath);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error("Invalid receipt storage path");
  }
  return resolved;
}

export async function savePrivateReceiptFile(params: {
  userId: string;
  receiptId: string;
  originalName: string;
  buffer: Buffer;
}): Promise<string> {
  const relativePath = buildReceiptStoragePath(params);
  try {
    const fullPath = resolveInsideStorage(relativePath);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, params.buffer);
  } catch {
    // Serverless hosts may have read-only disks; PostgreSQL receipt_blobs holds durable bytes.
  }

  return relativePath;
}

export async function readPrivateReceiptFile(
  relativePath: string
): Promise<Buffer> {
  const resolved = resolveInsideStorage(relativePath);
  return fs.readFile(resolved);
}

/**
 * Loads receipt bytes from durable PostgreSQL `receipt_blobs` first, falling
 * back to local disk for receipts uploaded prior to blob storage migration.
 */
export async function loadReceiptFileBuffer(params: {
  userId: string;
  receiptId: string;
  filePath: string;
}): Promise<Buffer> {
  const dbBlob = await withUserDb(params.userId, async (client) => {
    const res = await client.query<{ content: Buffer }>(
      `select content from public.receipt_blobs where receipt_id = $1 and user_id = $2`,
      [params.receiptId, params.userId]
    );
    return res.rows[0]?.content ?? null;
  });

  if (dbBlob) {
    return Buffer.isBuffer(dbBlob) ? dbBlob : Buffer.from(dbBlob);
  }

  return readPrivateReceiptFile(params.filePath);
}

export async function deletePrivateReceiptFile(
  relativePath: string
): Promise<void> {
  try {
    const resolved = resolveInsideStorage(relativePath);
    await fs.rm(resolved, { force: true });
  } catch {
    // Best-effort local cleanup
  }
}
