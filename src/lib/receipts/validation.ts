import type {
  ConfidenceScores,
  ReceiptStatus,
  ValidationWarning,
} from "@/types/database";

const VALID_ISO_CURRENCIES = new Set([
  "AED", "AFN", "ALL", "AMD", "ANG", "AOA", "ARS", "AUD", "AWG", "AZN",
  "BAM", "BBD", "BDT", "BGN", "BHD", "BIF", "BMD", "BND", "BOB", "BRL",
  "BSD", "BTN", "BWP", "BYN", "BZD", "CAD", "CDF", "CHF", "CLP", "CNY",
  "COP", "CRC", "CUP", "CVE", "CZK", "DJF", "DKK", "DOP", "DZD", "EGP",
  "ERN", "ETB", "EUR", "FJD", "FKP", "GBP", "GEL", "GHS", "GIP", "GMD",
  "GNF", "GTQ", "GYD", "HKD", "HNL", "HRK", "HTG", "HUF", "IDR", "ILS",
  "INR", "IQD", "IRR", "ISK", "JMD", "JOD", "JPY", "KES", "KGS", "KHR",
  "KMF", "KPW", "KRW", "KWD", "KYD", "KZT", "LAK", "LBP", "LKR", "LRD",
  "LSL", "LYD", "MAD", "MDL", "MGA", "MKD", "MMK", "MNT", "MOP", "MRU",
  "MUR", "MVR", "MWK", "MXN", "MYR", "MZN", "NAD", "NGN", "NIO", "NOK",
  "NPR", "NZD", "OMR", "PAB", "PEN", "PGK", "PHP", "PKR", "PLN", "PYG",
  "QAR", "RON", "RSD", "RUB", "RWF", "SAR", "SBD", "SCR", "SDG", "SEK",
  "SGD", "SHP", "SLE", "SOS", "SRD", "SSP", "STN", "SYP", "SZL", "THB",
  "TJS", "TMT", "TND", "TOP", "TRY", "TTD", "TWD", "TZS", "UAH", "UGX",
  "USD", "UYU", "UZS", "VES", "VND", "VUV", "WST", "XAF", "XCD", "XOF",
  "XPF", "YER", "ZAR", "ZMW", "ZWL",
]);

export const LOW_CONFIDENCE_THRESHOLD = 0.7;
const ARITHMETIC_TOLERANCE = 0.05;

export function isValidIsoCurrency(code: string | null | undefined): boolean {
  if (!code) return false;
  return VALID_ISO_CURRENCIES.has(code.trim().toUpperCase());
}

export interface ValidatableLineItem {
  description: string;
  quantity: number | null;
  unit_price: number | null;
  amount: number | null;
}

export interface DuplicateMatches {
  hashMatchId?: string | null;
  hashMatchName?: string | null;
  transactionMatchId?: string | null;
  transactionMatchName?: string | null;
}

export interface ValidateReceiptInput {
  merchant_name: string | null;
  transaction_date: string | null;
  total_amount: number | null;
  original_currency: string | null;
  tax_amount: number | null;
  confidence_scores: ConfidenceScores;
  line_items: ValidatableLineItem[];
  is_readable_receipt?: boolean;
  unreadable_reason?: string | null;
  is_manually_corrected?: boolean;
  duplicates?: DuplicateMatches;
}

function makeWarningId(code: string, suffix?: string): string {
  return suffix ? `${code}:${suffix}` : code;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function validateReceiptData(
  input: ValidateReceiptInput
): ValidationWarning[] {
  const warnings: ValidationWarning[] = [];

  const allCoreFieldsMissing =
    !input.merchant_name &&
    !input.transaction_date &&
    input.total_amount === null;

  if (input.is_readable_receipt === false || allCoreFieldsMissing) {
    warnings.push({
      id: makeWarningId("UNREADABLE_DOCUMENT"),
      code: "UNREADABLE_DOCUMENT",
      severity: "error",
      message:
        input.unreadable_reason ||
        "Document could not be recognized as a readable receipt. Review or enter fields manually.",
    });
  }

  // Duplicate checks
  if (input.duplicates?.hashMatchId) {
    warnings.push({
      id: makeWarningId("DUPLICATE_FILE_HASH", input.duplicates.hashMatchId),
      code: "DUPLICATE_FILE_HASH",
      severity: "warning",
      related_receipt_id: input.duplicates.hashMatchId,
      message: `Exact duplicate file detected (matches ${
        input.duplicates.hashMatchName || "an earlier receipt"
      }).`,
    });
  } else if (input.duplicates?.transactionMatchId) {
    warnings.push({
      id: makeWarningId(
        "DUPLICATE_TRANSACTION",
        input.duplicates.transactionMatchId
      ),
      code: "DUPLICATE_TRANSACTION",
      severity: "warning",
      related_receipt_id: input.duplicates.transactionMatchId,
      message: `Possible duplicate transaction: same merchant, date, and total as ${
        input.duplicates.transactionMatchName || "an earlier receipt"
      }.`,
    });
  }

  // Missing / invalid core fields
  if (!input.merchant_name || !input.merchant_name.trim()) {
    warnings.push({
      id: makeWarningId("MISSING_MERCHANT"),
      code: "MISSING_MERCHANT",
      severity: "warning",
      field: "merchant_name",
      message: "Merchant name is missing or unreadable.",
    });
  }

  if (!input.transaction_date) {
    warnings.push({
      id: makeWarningId("MISSING_DATE"),
      code: "MISSING_DATE",
      severity: "warning",
      field: "transaction_date",
      message: "Transaction date is missing or unreadable.",
    });
  } else {
    const parsedDate = new Date(`${input.transaction_date}T00:00:00Z`);
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    if (Number.isNaN(parsedDate.getTime())) {
      warnings.push({
        id: makeWarningId("INVALID_DATE"),
        code: "INVALID_DATE",
        severity: "error",
        field: "transaction_date",
        message: `Transaction date "${input.transaction_date}" is not a valid calendar date.`,
      });
    } else if (parsedDate > tomorrow) {
      warnings.push({
        id: makeWarningId("FUTURE_DATE"),
        code: "FUTURE_DATE",
        severity: "warning",
        field: "transaction_date",
        message: `Transaction date (${input.transaction_date}) is in the future. Confirm if this was misread.`,
      });
    }
  }

  if (input.total_amount === null || input.total_amount === undefined) {
    warnings.push({
      id: makeWarningId("MISSING_TOTAL"),
      code: "MISSING_TOTAL",
      severity: "warning",
      field: "total_amount",
      message: "Total amount is missing or unreadable.",
    });
  } else if (input.total_amount <= 0) {
    warnings.push({
      id: makeWarningId("INVALID_TOTAL"),
      code: "INVALID_TOTAL",
      severity: "error",
      field: "total_amount",
      message: `Total amount (${input.total_amount}) must be greater than zero.`,
    });
  }

  if (!input.original_currency) {
    warnings.push({
      id: makeWarningId("MISSING_CURRENCY"),
      code: "MISSING_CURRENCY",
      severity: "warning",
      field: "original_currency",
      message: "Currency code is missing or could not be identified.",
    });
  } else if (!isValidIsoCurrency(input.original_currency)) {
    warnings.push({
      id: makeWarningId("INVALID_CURRENCY"),
      code: "INVALID_CURRENCY",
      severity: "error",
      field: "original_currency",
      message: `Currency "${input.original_currency}" is not a recognized ISO 4217 currency code.`,
    });
  }

  if (
    input.tax_amount !== null &&
    input.tax_amount !== undefined &&
    input.tax_amount < 0
  ) {
    warnings.push({
      id: makeWarningId("INVALID_TAX"),
      code: "INVALID_TAX",
      severity: "error",
      field: "tax_amount",
      message: "Tax amount cannot be negative.",
    });
  } else if (
    input.tax_amount !== null &&
    input.total_amount !== null &&
    input.tax_amount > input.total_amount
  ) {
    warnings.push({
      id: makeWarningId("TAX_EXCEEDS_TOTAL"),
      code: "TAX_EXCEEDS_TOTAL",
      severity: "error",
      field: "tax_amount",
      message: `Tax amount (${input.tax_amount.toFixed(
        2
      )}) exceeds total amount (${input.total_amount.toFixed(2)}).`,
    });
  }

  // Per-line-item arithmetic: quantity * unit_price == amount
  input.line_items.forEach((item, idx) => {
    if (
      item.quantity !== null &&
      item.unit_price !== null &&
      item.amount !== null
    ) {
      const expected = round2(item.quantity * item.unit_price);
      const diff = Math.abs(expected - item.amount);
      if (diff > ARITHMETIC_TOLERANCE) {
        warnings.push({
          id: makeWarningId("LINE_ITEM_ARITHMETIC", String(idx)),
          code: "LINE_ITEM_ARITHMETIC",
          severity: "warning",
          field: "line_items",
          message: `Line item "${item.description}": ${item.quantity} × ${item.unit_price.toFixed(
            2
          )} = ${expected.toFixed(2)}, but line amount is ${item.amount.toFixed(
            2
          )}.`,
        });
      }
    }
  });

  // Aggregate arithmetic: line items sum (+ tax) vs total_amount
  const itemsWithAmounts = input.line_items.filter(
    (item) => item.amount !== null && item.amount !== undefined
  );
  if (itemsWithAmounts.length > 0 && input.total_amount !== null) {
    const lineSum = round2(
      itemsWithAmounts.reduce((sum, item) => sum + (item.amount ?? 0), 0)
    );
    const tax = input.tax_amount ?? 0;
    const sumWithTax = round2(lineSum + tax);

    const matchesDirectly =
      Math.abs(lineSum - input.total_amount) <= ARITHMETIC_TOLERANCE;
    const matchesWithTax =
      input.tax_amount !== null &&
      Math.abs(sumWithTax - input.total_amount) <= ARITHMETIC_TOLERANCE;

    if (!matchesDirectly && !matchesWithTax) {
      const expectedLabel =
        input.tax_amount !== null
          ? `line items (${lineSum.toFixed(2)}) + tax (${tax.toFixed(
              2
            )}) = ${sumWithTax.toFixed(2)}`
          : `line items sum (${lineSum.toFixed(2)})`;
      const diff = round2(
        Math.abs(
          (input.tax_amount !== null ? sumWithTax : lineSum) -
            input.total_amount
        )
      );
      warnings.push({
        id: makeWarningId("ARITHMETIC_MISMATCH"),
        code: "ARITHMETIC_MISMATCH",
        severity: "warning",
        field: "total_amount",
        message: `Arithmetic mismatch: ${expectedLabel}, but total is ${input.total_amount.toFixed(
          2
        )} (difference: ${diff.toFixed(2)}).`,
      });
    }
  }

  // Low confidence checks (skip if user already manually verified/corrected)
  if (!input.is_manually_corrected) {
    const fieldMap: Array<{
      key: keyof ConfidenceScores;
      dbField: string;
      label: string;
      present: boolean;
    }> = [
      {
        key: "merchant",
        dbField: "merchant_name",
        label: "Merchant",
        present: Boolean(input.merchant_name),
      },
      {
        key: "date",
        dbField: "transaction_date",
        label: "Transaction date",
        present: Boolean(input.transaction_date),
      },
      {
        key: "total",
        dbField: "total_amount",
        label: "Total amount",
        present: input.total_amount !== null,
      },
      {
        key: "currency",
        dbField: "original_currency",
        label: "Currency",
        present: Boolean(input.original_currency),
      },
    ];

    for (const entry of fieldMap) {
      const score = input.confidence_scores?.[entry.key];
      if (
        entry.present &&
        typeof score === "number" &&
        score < LOW_CONFIDENCE_THRESHOLD
      ) {
        warnings.push({
          id: makeWarningId("LOW_CONFIDENCE", entry.key),
          code: "LOW_CONFIDENCE",
          severity: "info",
          field: entry.dbField,
          message: `${entry.label} extraction confidence is ${Math.round(
            score * 100
          )}%. Please verify against the original document.`,
        });
      }
    }
  }

  return warnings;
}

export function mergeWarningResolutions(
  freshWarnings: ValidationWarning[],
  previousWarnings: ValidationWarning[]
): ValidationWarning[] {
  const prevById = new Map<string, ValidationWarning>();
  for (const w of previousWarnings) {
    const key = w.id || w.code;
    prevById.set(key, w);
  }

  return freshWarnings.map((w) => {
    const key = w.id || w.code;
    const prev = prevById.get(key);
    if (prev?.resolved && prev.message === w.message) {
      return {
        ...w,
        resolved: true,
        resolved_at: prev.resolved_at,
        resolution_note: prev.resolution_note,
      };
    }
    return {
      ...w,
      resolved: false,
    };
  });
}

export function computeReviewStatus(
  warnings: ValidationWarning[],
  currentStatus?: ReceiptStatus
): { needsReview: boolean; status: ReceiptStatus } {
  const unresolved = warnings.filter((w) => !w.resolved);
  const needsReview = unresolved.length > 0;
  if (currentStatus === "failed") {
    return { needsReview: true, status: "failed" };
  }
  return {
    needsReview,
    status: needsReview ? "needs_review" : "processed",
  };
}
