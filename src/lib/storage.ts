import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const STORAGE_ROOT = path.join(
  /*turbopackIgnore: true*/ process.cwd(),
  "storage",
  "receipts"
);

export function computeSha256(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function sanitizeFileName(name: string): string {
  const base = path.basename(name).replace(/[^a-zA-Z0-9._-]/g, "_");
  return base.slice(0, 120) || "receipt";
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
  const safeName = sanitizeFileName(params.originalName);
  const safeUser = sanitizeFileName(params.userId);
  const safeReceipt = sanitizeFileName(params.receiptId);
  const relativePath = `${safeUser}/${safeReceipt}/${safeName}`;
  const fullPath = resolveInsideStorage(relativePath);

  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, params.buffer);

  return relativePath;
}

export async function readPrivateReceiptFile(
  relativePath: string
): Promise<Buffer> {
  const resolved = resolveInsideStorage(relativePath);
  return fs.readFile(resolved);
}

export async function deletePrivateReceiptFile(
  relativePath: string
): Promise<void> {
  const resolved = resolveInsideStorage(relativePath);
  await fs.rm(resolved, { force: true });
}
