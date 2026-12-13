import { withUserDb } from "@/lib/db";
import {
  convertReceiptCurrency,
  type ReceiptConversionResult,
} from "@/lib/fx/rates";
import { evaluateReceiptPolicies } from "@/lib/policies/evaluator";
import { findDuplicateMatches } from "@/lib/receipts/duplicates";
import {
  extractReceiptWithGemini,
  isGeminiConfigured,
} from "@/lib/receipts/gemini-extract";
import { extractDocumentText } from "@/lib/receipts/ocr";
import {
  computeReviewStatus,
  validateReceiptData,
} from "@/lib/receipts/validation";
import type { Receipt, ValidationWarning } from "@/types/database";

async function addProcessingLog(params: {
  userId: string;
  receiptId: string;
  stage: string;
  status: "started" | "succeeded" | "warning" | "failed";
  message: string;
  metadata?: Record<string, unknown>;
}) {
  await withUserDb(params.userId, async (client) => {
    await client.query(
      `insert into public.processing_logs (receipt_id, user_id, stage, status, message, metadata)
       values ($1, $2, $3, $4, $5, $6::jsonb)`,
      [
        params.receiptId,
        params.userId,
        params.stage,
        params.status,
        params.message,
        JSON.stringify(params.metadata ?? {}),
      ]
    );
  });
}

export async function processReceiptExtraction(params: {
  userId: string;
  receiptId: string;
  buffer: Buffer;
  mimeType: string;
  reportingCurrency: string;
}): Promise<Receipt | null> {
  const { userId, receiptId, buffer, mimeType, reportingCurrency } = params;

  const receiptMeta = await withUserDb(userId, async (client) => {
    const res = await client.query<{ file_hash: string }>(
      `update public.receipts
       set status = 'processing'
       where id = $1 and user_id = $2
       returning file_hash`,
      [receiptId, userId]
    );
    return res.rows[0] ?? null;
  });

  if (!receiptMeta) return null;

  await addProcessingLog({
    userId,
    receiptId,
    stage: "ocr",
    status: "started",
    message: `Starting text extraction (${mimeType}).`,
  });

  const ocr = await extractDocumentText(buffer, mimeType);

  await withUserDb(userId, async (client) => {
    await client.query(
      `update public.receipts set raw_ocr_text = $1 where id = $2 and user_id = $3`,
      [ocr.text || null, receiptId, userId]
    );
  });

  await addProcessingLog({
    userId,
    receiptId,
    stage: "ocr",
    status: ocr.warning ? "warning" : "succeeded",
    message:
      ocr.warning ??
      `Extracted ${ocr.text.length} characters via ${ocr.method}.`,
    metadata: { method: ocr.method, length: ocr.text.length },
  });

  if (!isGeminiConfigured()) {
    const dupCheck = await withUserDb(userId, (client) =>
      findDuplicateMatches(client, {
        userId,
        receiptId,
        fileHash: receiptMeta.file_hash,
        merchantName: null,
        transactionDate: null,
        totalAmount: null,
        originalCurrency: null,
      })
    );

    const warnings: ValidationWarning[] = [
      {
        id: "GEMINI_UNCONFIGURED",
        code: "GEMINI_UNCONFIGURED",
        severity: "error",
        message:
          "GEMINI_API_KEY is not configured. Add it to .env.local and click Retry Extraction.",
      },
    ];

    if (dupCheck.hashMatchId) {
      warnings.push({
        id: `DUPLICATE_FILE_HASH:${dupCheck.hashMatchId}`,
        code: "DUPLICATE_FILE_HASH",
        severity: "warning",
        related_receipt_id: dupCheck.hashMatchId,
        message: `Exact duplicate file detected (matches ${
          dupCheck.hashMatchName || "an earlier receipt"
        }).`,
      });
    }

    const failedReceipt = await withUserDb(userId, async (client) => {
      const res = await client.query<Receipt>(
        `update public.receipts
         set status = 'failed',
             needs_review = true,
             is_duplicate_of = $1,
             validation_warnings = $2::jsonb
         where id = $3 and user_id = $4
         returning *`,
        [
          dupCheck.hashMatchId ?? null,
          JSON.stringify(warnings),
          receiptId,
          userId,
        ]
      );
      return res.rows[0] ?? null;
    });

    await addProcessingLog({
      userId,
      receiptId,
      stage: "ai_extraction",
      status: "failed",
      message: "Skipped AI extraction because GEMINI_API_KEY is not set.",
    });

    return failedReceipt;
  }

  await addProcessingLog({
    userId,
    receiptId,
    stage: "ai_extraction",
    status: "started",
    message: "Calling Gemini structured JSON receipt extraction.",
  });

  try {
    const extracted = await extractReceiptWithGemini({
      buffer,
      mimeType,
      ocrText: ocr.text,
    });

    // Historical currency conversion via external FX API (never AI-guessed)
    const fxConversion: ReceiptConversionResult =
      await convertReceiptCurrency({
        totalAmount: extracted.total,
        originalCurrency: extracted.currency,
        transactionDate: extracted.date,
        reportingCurrency,
      });

    const { updated, warnings, duplicates } = await withUserDb(
      userId,
      async (client) => {
        const dupMatches = await findDuplicateMatches(client, {
          userId,
          receiptId,
          fileHash: receiptMeta.file_hash,
          merchantName: extracted.merchant,
          transactionDate: extracted.date,
          totalAmount: extracted.total,
          originalCurrency: extracted.currency,
        });

        const validationWarnings = validateReceiptData({
          merchant_name: extracted.merchant,
          transaction_date: extracted.date,
          total_amount: extracted.total,
          original_currency: extracted.currency,
          tax_amount: extracted.tax,
          confidence_scores: extracted.confidence,
          line_items: extracted.line_items,
          is_readable_receipt: extracted.is_readable_receipt,
          unreadable_reason: extracted.unreadable_reason,
          is_manually_corrected: false,
          duplicates: dupMatches,
        });

        if (
          extracted.total !== null &&
          extracted.currency &&
          fxConversion.exchangeRate === null
        ) {
          validationWarnings.push({
            id: "FX_RATE_UNAVAILABLE",
            code: "FX_RATE_UNAVAILABLE",
            severity: "warning",
            field: "original_currency",
            message:
              fxConversion.fallbackReason ||
              `Historical exchange rate unavailable for ${extracted.currency} → ${reportingCurrency}.`,
          });
        }

        const { needsReview, status } = computeReviewStatus(validationWarnings);
        const duplicateOf =
          dupMatches.hashMatchId ?? dupMatches.transactionMatchId ?? null;

        const res = await client.query<Receipt>(
          `update public.receipts
           set status = $1,
               needs_review = $2,
               is_manually_corrected = false,
               merchant_name = $3,
               transaction_date = $4,
               total_amount = $5,
               original_currency = $6,
               tax_amount = $7,
               category = $8,
               reporting_currency = $9,
               exchange_rate = $10,
               converted_amount = $11,
               exchange_rate_date = $12,
               is_fallback_rate = $13,
               rate_source = $14,
               confidence_scores = $15::jsonb,
               validation_warnings = $16::jsonb,
               is_duplicate_of = $17,
               raw_ai_json = $18::jsonb
           where id = $19 and user_id = $20
           returning *`,
          [
            status,
            needsReview,
            extracted.merchant,
            extracted.date,
            extracted.total,
            extracted.currency,
            extracted.tax,
            extracted.category,
            fxConversion.reportingCurrency,
            fxConversion.exchangeRate,
            fxConversion.convertedAmount,
            fxConversion.exchangeRateDate,
            fxConversion.isFallbackRate,
            fxConversion.rateSource,
            JSON.stringify(extracted.confidence),
            JSON.stringify(validationWarnings),
            duplicateOf,
            JSON.stringify(extracted.raw_json),
            receiptId,
            userId,
          ]
        );

        await client.query(
          `delete from public.receipt_line_items where receipt_id = $1 and user_id = $2`,
          [receiptId, userId]
        );

        for (let i = 0; i < extracted.line_items.length; i++) {
          const item = extracted.line_items[i];
          await client.query(
            `insert into public.receipt_line_items
             (receipt_id, user_id, description, quantity, unit_price, amount, line_order)
             values ($1, $2, $3, $4, $5, $6, $7)`,
            [
              receiptId,
              userId,
              item.description,
              item.quantity,
              item.unit_price,
              item.amount,
              i,
            ]
          );
        }

        return {
          updated: res.rows[0] ?? null,
          warnings: validationWarnings,
          duplicates: dupMatches,
        };
      }
    );

    if (fxConversion.exchangeRate !== null) {
      await addProcessingLog({
        userId,
        receiptId,
        stage: "fx_conversion",
        status: fxConversion.isFallbackRate ? "warning" : "succeeded",
        message:
          fxConversion.fallbackReason ||
          `Converted ${extracted.currency} → ${fxConversion.reportingCurrency} at ${fxConversion.exchangeRate} (${fxConversion.rateSource}, ${fxConversion.exchangeRateDate}).`,
        metadata: {
          rate: fxConversion.exchangeRate,
          source: fxConversion.rateSource,
          rateDate: fxConversion.exchangeRateDate,
          isFallback: fxConversion.isFallbackRate,
        },
      });
    }

    await addProcessingLog({
      userId,
      receiptId,
      stage: "validation",
      status: warnings.length > 0 ? "warning" : "succeeded",
      message:
        warnings.length > 0
          ? `Validation flagged ${warnings.length} issue(s) for review.`
          : "All deterministic validation checks passed.",
      metadata: {
        warningCodes: warnings.map((w) => w.code),
        duplicateOf:
          duplicates.hashMatchId ?? duplicates.transactionMatchId ?? null,
      },
    });

    await evaluateReceiptPolicies(userId, receiptId, { writeLog: true });

    return updated;
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Gemini extraction failed.";

    const failedReceipt = await withUserDb(userId, async (client) => {
      const dupCheck = await findDuplicateMatches(client, {
        userId,
        receiptId,
        fileHash: receiptMeta.file_hash,
        merchantName: null,
        transactionDate: null,
        totalAmount: null,
        originalCurrency: null,
      });

      const warnings: ValidationWarning[] = [
        {
          id: "EXTRACTION_FAILED",
          code: "EXTRACTION_FAILED",
          severity: "error",
          message,
        },
      ];

      if (dupCheck.hashMatchId) {
        warnings.push({
          id: `DUPLICATE_FILE_HASH:${dupCheck.hashMatchId}`,
          code: "DUPLICATE_FILE_HASH",
          severity: "warning",
          related_receipt_id: dupCheck.hashMatchId,
          message: `Exact duplicate file detected (matches ${
            dupCheck.hashMatchName || "an earlier receipt"
          }).`,
        });
      }

      const res = await client.query<Receipt>(
        `update public.receipts
         set status = 'failed',
             needs_review = true,
             is_duplicate_of = $1,
             validation_warnings = $2::jsonb
         where id = $3 and user_id = $4
         returning *`,
        [
          dupCheck.hashMatchId ?? null,
          JSON.stringify(warnings),
          receiptId,
          userId,
        ]
      );
      return res.rows[0] ?? null;
    });

    await addProcessingLog({
      userId,
      receiptId,
      stage: "ai_extraction",
      status: "failed",
      message,
    });

    return failedReceipt;
  }
}
