import { toIsoDateString } from "@/lib/utils";
import type {
  ProcessingLog,
  Receipt,
  ReceiptLineItem,
} from "@/types/database";

export function normalizeReceiptRow(row: Receipt): Receipt {
  return {
    ...row,
    file_size_bytes: Number(row.file_size_bytes),
    transaction_date: toIsoDateString(row.transaction_date),
    total_amount:
      row.total_amount !== null ? Number(row.total_amount) : null,
    tax_amount: row.tax_amount !== null ? Number(row.tax_amount) : null,
    exchange_rate:
      row.exchange_rate !== null ? Number(row.exchange_rate) : null,
    converted_amount:
      row.converted_amount !== null ? Number(row.converted_amount) : null,
    exchange_rate_date: toIsoDateString(row.exchange_rate_date),
    confidence_scores: row.confidence_scores ?? {},
    validation_warnings: Array.isArray(row.validation_warnings)
      ? row.validation_warnings
      : [],
  };
}

export function normalizeLineItemRow(row: ReceiptLineItem): ReceiptLineItem {
  return {
    ...row,
    quantity: row.quantity !== null ? Number(row.quantity) : null,
    unit_price: row.unit_price !== null ? Number(row.unit_price) : null,
    amount: row.amount !== null ? Number(row.amount) : null,
  };
}

export interface ReceiptDetailPayload {
  receipt: Receipt;
  lineItems: ReceiptLineItem[];
  logs: ProcessingLog[];
}
