import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { formatDbErrorMessage, withUserDb } from "@/lib/db";
import { isBackendConfigured } from "@/lib/env";
import { convertReceiptCurrency } from "@/lib/fx/rates";
import { evaluateReceiptPolicies } from "@/lib/policies/evaluator";
import { findDuplicateMatches } from "@/lib/receipts/duplicates";
import {
  normalizeLineItemRow,
  normalizeReceiptRow,
} from "@/lib/receipts/queries";
import {
  computeReviewStatus,
  mergeWarningResolutions,
  validateReceiptData,
} from "@/lib/receipts/validation";
import { deletePrivateReceiptFile } from "@/lib/storage";
import { EXPENSE_CATEGORIES } from "@/lib/utils";
import type {
  PolicyViolation,
  ProcessingLog,
  Receipt,
  ReceiptLineItem,
  ValidationWarning,
} from "@/types/database";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const lineItemPatchSchema = z.object({
  description: z.string().trim().min(1, "Item description is required").max(300),
  quantity: z.number().finite().nonnegative().nullable().optional(),
  unit_price: z.number().finite().nonnegative().nullable().optional(),
  amount: z.number().finite().nullable().optional(),
});

const patchReceiptSchema = z.object({
  merchant_name: z.string().trim().max(200).nullable().optional(),
  transaction_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format")
    .nullable()
    .optional(),
  total_amount: z.number().finite().nullable().optional(),
  original_currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Use a 3-letter currency code")
    .nullable()
    .optional(),
  tax_amount: z.number().finite().nullable().optional(),
  category: z
    .string()
    .trim()
    .refine(
      (val) =>
        EXPENSE_CATEGORIES.includes(
          val as (typeof EXPENSE_CATEGORIES)[number]
        ),
      "Invalid expense category"
    )
    .nullable()
    .optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  line_items: z.array(lineItemPatchSchema).max(200).optional(),
  refresh_fx: z.boolean().optional(),
  warning_action: z
    .object({
      action: z.enum(["resolve", "reopen"]),
      warning_id: z.string().min(1),
      resolution_note: z.string().trim().max(500).optional(),
    })
    .optional(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isBackendConfigured()) {
    return NextResponse.json(
      { error: "Database is not configured" },
      { status: 503 }
    );
  }

  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json({ error: "Invalid receipt ID" }, { status: 400 });
  }

  const data = await withUserDb(user.id, async (client) => {
    const receiptRes = await client.query<Receipt>(
      `select * from public.receipts where id = $1 and user_id = $2`,
      [id, user.id]
    );
    const receipt = receiptRes.rows[0];
    if (!receipt) return null;

    const itemsRes = await client.query<ReceiptLineItem>(
      `select * from public.receipt_line_items
       where receipt_id = $1 and user_id = $2
       order by line_order asc`,
      [id, user.id]
    );
    const logsRes = await client.query<ProcessingLog>(
      `select * from public.processing_logs
       where receipt_id = $1 and user_id = $2
       order by created_at desc`,
      [id, user.id]
    );
    const violationsRes = await client.query<PolicyViolation>(
      `select * from public.policy_violations
       where receipt_id = $1 and user_id = $2
       order by created_at desc`,
      [id, user.id]
    );

    return {
      receipt: normalizeReceiptRow(receipt),
      lineItems: itemsRes.rows.map(normalizeLineItemRow),
      logs: logsRes.rows,
      violations: violationsRes.rows.map((v) => ({
        ...v,
        actual_amount:
          v.actual_amount !== null ? Number(v.actual_amount) : null,
        allowed_limit:
          v.allowed_limit !== null ? Number(v.allowed_limit) : null,
        exceeded_amount:
          v.exceeded_amount !== null ? Number(v.exceeded_amount) : null,
      })),
    };
  });

  if (!data) {
    return NextResponse.json({ error: "Receipt not found" }, { status: 404 });
  }

  return NextResponse.json(data);
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isBackendConfigured()) {
    return NextResponse.json(
      { error: "Database is not configured" },
      { status: 503 }
    );
  }

  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json({ error: "Invalid receipt ID" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = patchReceiptSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Validation failed" },
      { status: 400 }
    );
  }

  const payload = parsed.data;

  try {
    const existingForFx = await withUserDb(user.id, async (client) => {
    const res = await client.query<Receipt>(
      `select * from public.receipts where id = $1 and user_id = $2`,
      [id, user.id]
    );
    return res.rows[0] ? normalizeReceiptRow(res.rows[0]) : null;
  });

  if (!existingForFx) {
    return NextResponse.json({ error: "Receipt not found" }, { status: 404 });
  }

  const targetReportingCurrency = user.profile.preferred_currency || "USD";
  const fxTargetTotal =
    payload.total_amount !== undefined
      ? payload.total_amount !== null
        ? Math.round(payload.total_amount * 100) / 100
        : null
      : existingForFx.total_amount;
  const fxTargetCurrency =
    payload.original_currency !== undefined
      ? payload.original_currency
      : existingForFx.original_currency;
  const fxTargetDate =
    payload.transaction_date !== undefined
      ? payload.transaction_date
      : existingForFx.transaction_date;

  const shouldRefreshFx =
    !payload.warning_action &&
    (Boolean(payload.refresh_fx) ||
      payload.total_amount !== undefined ||
      payload.original_currency !== undefined ||
      payload.transaction_date !== undefined ||
      existingForFx.reporting_currency !== targetReportingCurrency ||
      existingForFx.exchange_rate === null);

  const fxConversion = shouldRefreshFx
    ? await convertReceiptCurrency({
        totalAmount: fxTargetTotal,
        originalCurrency: fxTargetCurrency,
        transactionDate: fxTargetDate,
        reportingCurrency: targetReportingCurrency,
      })
    : null;

  const updated = await withUserDb(user.id, async (client) => {
    const existingRes = await client.query<Receipt>(
      `select * from public.receipts where id = $1 and user_id = $2 for update`,
      [id, user.id]
    );
    const existingRow = existingRes.rows[0];
    if (!existingRow) return null;

    const existing = normalizeReceiptRow(existingRow);

    // Handle warning resolution/reopening
    if (payload.warning_action) {
      const { action, warning_id, resolution_note } = payload.warning_action;
      const nowIso = new Date().toISOString();
      const updatedWarnings: ValidationWarning[] =
        existing.validation_warnings.map((w) => {
          const wId = w.id || w.code;
          if (wId !== warning_id) return w;
          if (action === "resolve") {
            return {
              ...w,
              id: wId,
              resolved: true,
              resolved_at: nowIso,
              resolution_note: resolution_note || undefined,
            };
          }
          return {
            ...w,
            id: wId,
            resolved: false,
            resolved_at: undefined,
            resolution_note: undefined,
          };
        });

      const { needsReview, status } = computeReviewStatus(
        updatedWarnings,
        existing.status === "failed" ? undefined : existing.status
      );

      // If user resolves a duplicate warning, clear is_duplicate_of so this
      // transaction is counted as a legitimate separate expense; if reopened, restore it.
      let nextDuplicateOf = existing.is_duplicate_of;
      if (warning_id.startsWith("DUPLICATE_")) {
        if (action === "resolve") {
          nextDuplicateOf = null;
        } else {
          const targetWarning = updatedWarnings.find(
            (w) => (w.id || w.code) === warning_id
          );
          if (targetWarning?.related_receipt_id) {
            nextDuplicateOf = targetWarning.related_receipt_id;
          }
        }
      }

      const savedRes = await client.query<Receipt>(
        `update public.receipts
         set validation_warnings = $1::jsonb,
             needs_review = $2,
             status = $3,
             is_duplicate_of = $4
         where id = $5 and user_id = $6
         returning *`,
        [
          JSON.stringify(updatedWarnings),
          needsReview,
          status,
          nextDuplicateOf,
          id,
          user.id,
        ]
      );

      await client.query(
        `insert into public.processing_logs (receipt_id, user_id, stage, status, message, metadata)
         values ($1, $2, 'warning_review', 'succeeded', $3, $4::jsonb)`,
        [
          id,
          user.id,
          `Warning "${warning_id}" marked as ${
            action === "resolve" ? "resolved" : "unresolved"
          }.`,
          JSON.stringify({ warning_id, action, resolution_note }),
        ]
      );

      const itemsRes = await client.query<ReceiptLineItem>(
        `select * from public.receipt_line_items
         where receipt_id = $1 and user_id = $2
         order by line_order asc`,
        [id, user.id]
      );
      const logsRes = await client.query<ProcessingLog>(
        `select * from public.processing_logs
         where receipt_id = $1 and user_id = $2
         order by created_at desc`,
        [id, user.id]
      );

      return {
        receipt: normalizeReceiptRow(savedRes.rows[0]),
        lineItems: itemsRes.rows.map(normalizeLineItemRow),
        logs: logsRes.rows,
      };
    }

    // Handle manual field / line item correction
    const nextMerchant =
      payload.merchant_name !== undefined
        ? payload.merchant_name || null
        : existing.merchant_name;
    const nextDate =
      payload.transaction_date !== undefined
        ? payload.transaction_date
        : existing.transaction_date;
    const nextTotal =
      payload.total_amount !== undefined
        ? payload.total_amount !== null
          ? Math.round(payload.total_amount * 100) / 100
          : null
        : existing.total_amount;
    const nextCurrency =
      payload.original_currency !== undefined
        ? payload.original_currency
        : existing.original_currency;
    const nextTax =
      payload.tax_amount !== undefined
        ? payload.tax_amount !== null
          ? Math.round(payload.tax_amount * 100) / 100
          : null
        : existing.tax_amount;
    const nextCategory =
      payload.category !== undefined ? payload.category : existing.category;
    const nextNotes =
      payload.notes !== undefined ? payload.notes : existing.notes;

    const existingItemsRes = await client.query<ReceiptLineItem>(
      `select * from public.receipt_line_items
       where receipt_id = $1 and user_id = $2
       order by line_order asc`,
      [id, user.id]
    );
    const existingItems = existingItemsRes.rows.map(normalizeLineItemRow);

    const nextLineItems =
      payload.line_items !== undefined
        ? payload.line_items.map((item) => ({
            description: item.description,
            quantity: item.quantity ?? null,
            unit_price:
              item.unit_price !== null && item.unit_price !== undefined
                ? Math.round(item.unit_price * 100) / 100
                : null,
            amount:
              item.amount !== null && item.amount !== undefined
                ? Math.round(item.amount * 100) / 100
                : null,
          }))
        : existingItems.map((item) => ({
            description: item.description,
            quantity: item.quantity,
            unit_price: item.unit_price,
            amount: item.amount,
          }));

    if (payload.line_items !== undefined) {
      await client.query(
        `delete from public.receipt_line_items where receipt_id = $1 and user_id = $2`,
        [id, user.id]
      );
      for (let i = 0; i < nextLineItems.length; i++) {
        const item = nextLineItems[i];
        await client.query(
          `insert into public.receipt_line_items
           (receipt_id, user_id, description, quantity, unit_price, amount, line_order)
           values ($1, $2, $3, $4, $5, $6, $7)`,
          [
            id,
            user.id,
            item.description,
            item.quantity,
            item.unit_price,
            item.amount,
            i,
          ]
        );
      }
    }

    const dupMatches = await findDuplicateMatches(client, {
      userId: user.id,
      receiptId: id,
      fileHash: existing.file_hash,
      merchantName: nextMerchant,
      transactionDate: nextDate,
      totalAmount: nextTotal,
      originalCurrency: nextCurrency,
    });

    const freshWarnings = validateReceiptData({
      merchant_name: nextMerchant,
      transaction_date: nextDate,
      total_amount: nextTotal,
      original_currency: nextCurrency,
      tax_amount: nextTax,
      confidence_scores: existing.confidence_scores,
      line_items: nextLineItems,
      is_readable_receipt: true,
      is_manually_corrected: true,
      duplicates: dupMatches,
    });

    if (
      fxConversion &&
      nextTotal !== null &&
      nextCurrency &&
      fxConversion.exchangeRate === null
    ) {
      freshWarnings.push({
        id: "FX_RATE_UNAVAILABLE",
        code: "FX_RATE_UNAVAILABLE",
        severity: "warning",
        field: "original_currency",
        message:
          fxConversion.fallbackReason ||
          `Historical exchange rate unavailable for ${nextCurrency} → ${targetReportingCurrency}.`,
      });
    }

    const mergedWarnings = mergeWarningResolutions(
      freshWarnings,
      existing.validation_warnings
    );
    const { needsReview, status } = computeReviewStatus(mergedWarnings);
    const hasUnresolvedDuplicate = mergedWarnings.some(
      (w) =>
        !w.resolved &&
        (w.code === "DUPLICATE_FILE_HASH" || w.code === "DUPLICATE_TRANSACTION")
    );
    const duplicateOf = hasUnresolvedDuplicate
      ? dupMatches.hashMatchId ?? dupMatches.transactionMatchId ?? null
      : null;

    const reportingCurrency = fxConversion
      ? fxConversion.reportingCurrency
      : existing.reporting_currency;
    const exchangeRate = fxConversion
      ? fxConversion.exchangeRate
      : existing.exchange_rate;
    const convertedAmount = fxConversion
      ? fxConversion.convertedAmount
      : existing.converted_amount;
    const exchangeRateDate = fxConversion
      ? fxConversion.exchangeRateDate
      : existing.exchange_rate_date;
    const isFallbackRate = fxConversion
      ? fxConversion.isFallbackRate
      : existing.is_fallback_rate;
    const rateSource = fxConversion
      ? fxConversion.rateSource
      : existing.rate_source;

    const savedRes = await client.query<Receipt>(
      `update public.receipts
       set merchant_name = $1,
           transaction_date = $2,
           total_amount = $3,
           original_currency = $4,
           tax_amount = $5,
           category = $6,
           notes = $7,
           is_manually_corrected = $8,
           is_duplicate_of = $9,
           validation_warnings = $10::jsonb,
           needs_review = $11,
           status = $12,
           reporting_currency = $13,
           exchange_rate = $14,
           converted_amount = $15,
           exchange_rate_date = $16,
           is_fallback_rate = $17,
           rate_source = $18
       where id = $19 and user_id = $20
       returning *`,
      [
        nextMerchant,
        nextDate,
        nextTotal,
        nextCurrency,
        nextTax,
        nextCategory,
        nextNotes,
        payload.refresh_fx && Object.keys(payload).length === 1
          ? existing.is_manually_corrected
          : true,
        duplicateOf,
        JSON.stringify(mergedWarnings),
        needsReview,
        status,
        reportingCurrency,
        exchangeRate,
        convertedAmount,
        exchangeRateDate,
        isFallbackRate,
        rateSource,
        id,
        user.id,
      ]
    );

    const changedFields = Object.keys(payload).filter(
      (k) => payload[k as keyof typeof payload] !== undefined
    );

    await client.query(
      `insert into public.processing_logs (receipt_id, user_id, stage, status, message, metadata)
       values ($1, $2, $3, 'succeeded', $4, $5::jsonb)`,
      [
        id,
        user.id,
        payload.refresh_fx && Object.keys(payload).length === 1
          ? "fx_conversion"
          : "manual_correction",
        payload.refresh_fx && Object.keys(payload).length === 1
          ? fxConversion?.fallbackReason ||
            `Refreshed FX rate (${fxConversion?.rateSource ?? "unknown"}).`
          : `Manually updated ${changedFields.join(", ")}.`,
        JSON.stringify({ changedFields, remainingWarnings: mergedWarnings.length }),
      ]
    );

    const finalItemsRes = await client.query<ReceiptLineItem>(
      `select * from public.receipt_line_items
       where receipt_id = $1 and user_id = $2
       order by line_order asc`,
      [id, user.id]
    );
    const finalLogsRes = await client.query<ProcessingLog>(
      `select * from public.processing_logs
       where receipt_id = $1 and user_id = $2
       order by created_at desc`,
      [id, user.id]
    );

    return {
      receipt: normalizeReceiptRow(savedRes.rows[0]),
      lineItems: finalItemsRes.rows.map(normalizeLineItemRow),
      logs: finalLogsRes.rows,
    };
  });

  if (!updated) {
    return NextResponse.json({ error: "Receipt not found" }, { status: 404 });
  }

  if (!payload.warning_action) {
    const violations = await evaluateReceiptPolicies(user.id, id, {
      writeLog: true,
    });
    const refreshedLogs = await withUserDb(user.id, async (client) => {
      const logsRes = await client.query<ProcessingLog>(
        `select * from public.processing_logs
         where receipt_id = $1 and user_id = $2
         order by created_at desc`,
        [id, user.id]
      );
      return logsRes.rows;
    });
    return NextResponse.json({
      ...updated,
      logs: refreshedLogs,
      violations,
    });
  }

    return NextResponse.json(updated);
  } catch (error) {
    return NextResponse.json(
      { error: formatDbErrorMessage(error, "Failed to update receipt.") },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isBackendConfigured()) {
    return NextResponse.json(
      { error: "Database is not configured" },
      { status: 503 }
    );
  }

  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json({ error: "Invalid receipt ID" }, { status: 400 });
  }

  const deleted = await withUserDb(user.id, async (client) => {
    const res = await client.query<{ file_path: string }>(
      `delete from public.receipts
       where id = $1 and user_id = $2
       returning file_path`,
      [id, user.id]
    );
    return res.rows[0] ?? null;
  });

  if (!deleted) {
    return NextResponse.json({ error: "Receipt not found" }, { status: 404 });
  }

  await deletePrivateReceiptFile(deleted.file_path).catch(() => {});

  return NextResponse.json({ ok: true });
}
