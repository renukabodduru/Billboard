import crypto from "node:crypto";
import { withUserDb } from "@/lib/db";
import {
  detectReceiptMimeType,
  MAX_RECEIPT_FILE_BYTES,
} from "@/lib/receipts/file-validation";
import { processReceiptExtraction } from "@/lib/receipts/pipeline";
import { normalizeReceiptRow } from "@/lib/receipts/queries";
import { computeSha256, savePrivateReceiptFile } from "@/lib/storage";
import type { Receipt } from "@/types/database";

export interface IngestReceiptOutcome {
  fileName: string;
  ok: boolean;
  receipt?: Receipt;
  error?: string;
}

/**
 * Shared ingestion pipeline for web, email, and Telegram submissions.
 * Validates magic bytes & size, stores file privately, creates the DB record,
 * and triggers OCR + Gemini extraction + validation + FX + policy checks.
 */
export async function ingestReceiptBuffer(params: {
  userId: string;
  fileName: string;
  buffer: Buffer;
  source: "web" | "email" | "telegram";
  reportingCurrency: string;
  notes?: string | null;
}): Promise<IngestReceiptOutcome> {
  const { userId, fileName, buffer, source, reportingCurrency, notes } = params;

  if (buffer.length === 0) {
    return { fileName, ok: false, error: "File is empty." };
  }

  if (buffer.length > MAX_RECEIPT_FILE_BYTES) {
    return { fileName, ok: false, error: "File exceeds the 15 MB limit." };
  }

  const detectedMime = detectReceiptMimeType(buffer);
  if (!detectedMime) {
    return {
      fileName,
      ok: false,
      error: "Unsupported file format. Upload JPG, PNG, WEBP, or PDF.",
    };
  }

  const receiptId = crypto.randomUUID();
  const fileHash = computeSha256(buffer);

  try {
    const storagePath = await savePrivateReceiptFile({
      userId,
      receiptId,
      originalName: fileName,
      buffer,
    });

    await withUserDb(userId, async (client) => {
      await client.query(
        `insert into public.receipts
         (id, user_id, file_path, file_name, file_mime_type, file_size_bytes, file_hash, source, status, reporting_currency, notes)
         values ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9, $10)`,
        [
          receiptId,
          userId,
          storagePath,
          fileName,
          detectedMime,
          buffer.length,
          fileHash,
          source,
          reportingCurrency,
          notes ?? null,
        ]
      );

      await client.query(
        `insert into public.receipt_blobs (receipt_id, user_id, content)
         values ($1, $2, $3)
         on conflict (receipt_id) do update set content = excluded.content`,
        [receiptId, userId, buffer]
      );

      await client.query(
        `insert into public.processing_logs (receipt_id, user_id, stage, status, message, metadata)
         values ($1, $2, 'upload', 'succeeded', $3, $4::jsonb)`,
        [
          receiptId,
          userId,
          `Stored original file via ${source} (${detectedMime}, ${buffer.length} bytes).`,
          JSON.stringify({ fileHash, source }),
        ]
      );
    });

    const processed = await processReceiptExtraction({
      userId,
      receiptId,
      buffer,
      mimeType: detectedMime,
      reportingCurrency,
    });

    return {
      fileName,
      ok: true,
      receipt: processed ? normalizeReceiptRow(processed) : undefined,
    };
  } catch (error) {
    return {
      fileName,
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to store and process receipt.",
    };
  }
}
