import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { withUserDb } from "@/lib/db";
import { formatCurrency, toIsoDateString } from "@/lib/utils";
import type { ValidationWarning } from "@/types/database";

export interface ReportFilters {
  from?: string;
  to?: string;
  category?: string;
}

export interface ReportReceiptRow {
  id: string;
  merchant_name: string | null;
  transaction_date: string | null;
  total_amount: number | null;
  original_currency: string | null;
  exchange_rate: number | null;
  exchange_rate_date: string | null;
  is_fallback_rate: boolean;
  rate_source: string | null;
  converted_amount: number | null;
  reporting_currency: string;
  tax_amount: number | null;
  category: string | null;
  status: string;
  file_name: string;
  is_duplicate_of?: string | null;
  validation_warnings: ValidationWarning[];
  open_policy_violations: number;
}

export interface ReportDataset {
  rows: ReportReceiptRow[];
  summary: {
    reportingCurrency: string;
    totalReceipts: number;
    totalConverted: number;
    totalTaxConverted: number;
    receiptsWithWarnings: number;
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export async function fetchReportDataset(
  userId: string,
  reportingCurrency: string,
  filters: ReportFilters
): Promise<ReportDataset> {
  const conditions: string[] = ["r.user_id = $1"];
  const params: unknown[] = [userId];

  if (filters.from) {
    params.push(filters.from);
    conditions.push(
      `coalesce(r.transaction_date, r.created_at::date) >= $${params.length}::date`
    );
  }
  if (filters.to) {
    params.push(filters.to);
    conditions.push(
      `coalesce(r.transaction_date, r.created_at::date) <= $${params.length}::date`
    );
  }
  if (filters.category && filters.category !== "all") {
    params.push(filters.category);
    conditions.push(`r.category = $${params.length}`);
  }

  const rawRows = await withUserDb(userId, async (client) => {
    const res = await client.query<{
      id: string;
      merchant_name: string | null;
      transaction_date: string | null;
      total_amount: string | null;
      original_currency: string | null;
      exchange_rate: string | null;
      exchange_rate_date: string | null;
      is_fallback_rate: boolean;
      rate_source: string | null;
      converted_amount: string | null;
      reporting_currency: string | null;
      tax_amount: string | null;
      category: string | null;
      status: string;
      file_name: string;
      is_duplicate_of: string | null;
      validation_warnings: ValidationWarning[];
      open_policy_violations: string;
    }>(
      `select r.id,
              r.merchant_name,
              r.transaction_date::text,
              r.total_amount::text,
              r.original_currency,
              r.exchange_rate::text,
              r.exchange_rate_date::text,
              r.is_fallback_rate,
              r.rate_source,
              r.converted_amount::text,
              r.reporting_currency,
              r.tax_amount::text,
              r.category,
              r.status,
              r.file_name,
              r.is_duplicate_of,
              r.validation_warnings,
              (
                select count(*)::text
                from public.policy_violations pv
                where pv.receipt_id = r.id and pv.user_id = $1 and pv.status = 'open'
              ) as open_policy_violations
       from public.receipts r
       where ${conditions.join(" and ")}
       order by coalesce(r.transaction_date, r.created_at::date) desc, r.created_at desc`,
      params
    );
    return res.rows;
  });

  let totalConverted = 0;
  let totalTaxConverted = 0;
  let receiptsWithWarnings = 0;

  const rows: ReportReceiptRow[] = rawRows.map((r) => {
    const totalAmt = r.total_amount !== null ? Number(r.total_amount) : null;
    const convAmt =
      r.converted_amount !== null ? Number(r.converted_amount) : null;
    const exRate = r.exchange_rate !== null ? Number(r.exchange_rate) : null;
    const taxAmt = r.tax_amount !== null ? Number(r.tax_amount) : null;
    const warnings = Array.isArray(r.validation_warnings)
      ? r.validation_warnings
      : [];
    const openViolations = Number(r.open_policy_violations ?? 0);

    const effectiveConverted =
      convAmt !== null &&
      r.reporting_currency?.toUpperCase() === reportingCurrency.toUpperCase()
        ? convAmt
        : r.original_currency?.toUpperCase() === reportingCurrency.toUpperCase()
          ? totalAmt
          : null;

    const isDuplicate = Boolean(r.is_duplicate_of);

    if (effectiveConverted !== null && !isDuplicate) {
      totalConverted += effectiveConverted;
    }

    if (taxAmt !== null && !isDuplicate) {
      if (
        r.original_currency?.toUpperCase() === reportingCurrency.toUpperCase()
      ) {
        totalTaxConverted += taxAmt;
      } else if (
        exRate !== null &&
        r.reporting_currency?.toUpperCase() === reportingCurrency.toUpperCase()
      ) {
        totalTaxConverted += taxAmt * exRate;
      }
    }

    if (
      warnings.some((w) => !w.resolved) ||
      openViolations > 0
    ) {
      receiptsWithWarnings += 1;
    }

    return {
      id: r.id,
      merchant_name: r.merchant_name,
      transaction_date: toIsoDateString(r.transaction_date),
      total_amount: totalAmt,
      original_currency: r.original_currency,
      exchange_rate: exRate,
      exchange_rate_date: toIsoDateString(r.exchange_rate_date),
      is_fallback_rate: Boolean(r.is_fallback_rate),
      rate_source: r.rate_source,
      converted_amount: effectiveConverted,
      reporting_currency: r.reporting_currency || reportingCurrency,
      tax_amount: taxAmt,
      category: r.category,
      status: r.status,
      file_name: r.file_name,
      is_duplicate_of: r.is_duplicate_of,
      validation_warnings: warnings,
      open_policy_violations: openViolations,
    };
  });

  return {
    rows,
    summary: {
      reportingCurrency,
      totalReceipts: rows.length,
      totalConverted: round2(totalConverted),
      totalTaxConverted: round2(totalTaxConverted),
      receiptsWithWarnings,
    },
  };
}

export function formatWarningsSummary(row: ReportReceiptRow): string {
  const parts: string[] = [];
  const unresolved = row.validation_warnings.filter((w) => !w.resolved);
  for (const w of unresolved) {
    parts.push(`${w.code}: ${w.message}`);
  }
  if (row.open_policy_violations > 0) {
    parts.push(`${row.open_policy_violations} open policy violation(s)`);
  }
  if (row.is_fallback_rate && row.exchange_rate_date) {
    parts.push(`Fallback FX (${row.exchange_rate_date})`);
  }
  return parts.length > 0 ? parts.join(" | ") : "None";
}

export function escapeCsvCell(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return "";
  let str = String(raw);
  // Mitigate spreadsheet formula injection (=, +, -, @, tab, CR)
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generateCsvReport(dataset: ReportDataset): string {
  const headers = [
    "Merchant",
    "Transaction Date",
    "Original Amount",
    "Original Currency",
    "Exchange Rate",
    "FX Rate Date",
    "Fallback Rate",
    "Converted Amount",
    "Reporting Currency",
    "Tax",
    "Category",
    "Validation Warnings",
    "Status",
    "File Name",
  ];

  const lines: string[] = [headers.map(escapeCsvCell).join(",")];

  for (const row of dataset.rows) {
    const cells = [
      row.merchant_name ?? "",
      row.transaction_date ?? "",
      row.total_amount !== null ? row.total_amount.toFixed(2) : "",
      row.original_currency ?? "",
      row.exchange_rate !== null ? row.exchange_rate.toFixed(6) : "",
      row.exchange_rate_date ?? "",
      row.is_fallback_rate ? "Yes" : "No",
      row.converted_amount !== null ? row.converted_amount.toFixed(2) : "",
      row.reporting_currency,
      row.tax_amount !== null ? row.tax_amount.toFixed(2) : "",
      row.category ?? "",
      formatWarningsSummary(row),
      row.status,
      row.file_name,
    ];
    lines.push(cells.map(escapeCsvCell).join(","));
  }

  return "\uFEFF" + lines.join("\r\n");
}

export function generatePdfReport(params: {
  dataset: ReportDataset;
  userEmail: string;
  filters: ReportFilters;
}): Uint8Array {
  const { dataset, userEmail, filters } = params;
  const { rows, summary } = dataset;

  const doc = new jsPDF({
    orientation: "landscape",
    unit: "pt",
    format: "a4",
  });

  // Title & Metadata
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(17, 24, 39);
  doc.text("LedgerLens — Expense Report", 40, 42);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(107, 114, 128);
  const dateRangeLabel =
    filters.from || filters.to
      ? `${filters.from || "Start"} to ${filters.to || "Present"}`
      : "All dates";
  const categoryLabel =
    filters.category && filters.category !== "all"
      ? filters.category
      : "All categories";
  doc.text(
    `Account: ${userEmail}   |   Reporting Currency: ${summary.reportingCurrency}   |   Dates: ${dateRangeLabel}   |   Category: ${categoryLabel}`,
    40,
    60
  );

  // Summary KPI Box
  doc.setDrawColor(229, 231, 235);
  doc.setFillColor(249, 250, 251);
  doc.roundedRect(40, 74, 762, 40, 6, 6, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(17, 24, 39);
  doc.text(`Receipts: ${summary.totalReceipts}`, 56, 98);
  doc.text(
    `Total Converted: ${formatCurrency(
      summary.totalConverted,
      summary.reportingCurrency
    )}`,
    190,
    98
  );
  doc.text(
    `Est. Total Tax: ${formatCurrency(
      summary.totalTaxConverted,
      summary.reportingCurrency
    )}`,
    420,
    98
  );
  doc.text(
    `Flagged Receipts: ${summary.receiptsWithWarnings}`,
    630,
    98
  );

  const tableBody = rows.map((r) => [
    r.merchant_name ?? "Unidentified",
    r.transaction_date ?? "Missing",
    r.total_amount !== null ? r.total_amount.toFixed(2) : "—",
    r.original_currency ?? "—",
    r.exchange_rate !== null
      ? `${r.exchange_rate.toFixed(4)}${r.is_fallback_rate ? "*" : ""}`
      : "—",
    r.converted_amount !== null
      ? `${r.converted_amount.toFixed(2)} ${r.reporting_currency}`
      : "—",
    r.tax_amount !== null ? r.tax_amount.toFixed(2) : "—",
    r.category ?? "Uncategorized",
    formatWarningsSummary(r),
  ]);

  autoTable(doc, {
    startY: 128,
    margin: { left: 40, right: 40, bottom: 40 },
    head: [
      [
        "Merchant",
        "Date",
        "Orig. Amt",
        "CCY",
        "FX Rate",
        "Converted",
        "Tax",
        "Category",
        "Validation Warnings",
      ],
    ],
    body: tableBody,
    theme: "grid",
    styles: {
      fontSize: 8,
      cellPadding: 5,
      textColor: [31, 41, 55],
      lineColor: [229, 231, 235],
      lineWidth: 0.5,
      overflow: "linebreak",
    },
    headStyles: {
      fillColor: [239, 246, 255],
      textColor: [30, 58, 138],
      fontStyle: "bold",
    },
    columnStyles: {
      0: { cellWidth: 105 },
      1: { cellWidth: 62 },
      2: { cellWidth: 58, halign: "right" },
      3: { cellWidth: 36, halign: "center" },
      4: { cellWidth: 56, halign: "right" },
      5: { cellWidth: 78, halign: "right" },
      6: { cellWidth: 50, halign: "right" },
      7: { cellWidth: 85 },
      8: { cellWidth: "auto" },
    },
    didDrawPage: () => {
      const pageCount = doc.getNumberOfPages();
      const pageSize = doc.internal.pageSize;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(156, 163, 175);
      doc.text(
        `* indicates fallback FX rate   |   Generated ${new Date().toISOString().slice(0, 10)}   |   Page ${pageCount}`,
        40,
        pageSize.getHeight() - 18
      );
    },
  });

  return new Uint8Array(doc.output("arraybuffer"));
}
