import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { isBackendConfigured } from "@/lib/env";
import {
  fetchReportDataset,
  generateCsvReport,
  generatePdfReport,
} from "@/lib/reports/export";

export async function GET(request: Request) {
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

  const { searchParams } = new URL(request.url);
  const format = (searchParams.get("format") || "csv").toLowerCase();
  const from = searchParams.get("from")?.trim() || undefined;
  const to = searchParams.get("to")?.trim() || undefined;
  const category = searchParams.get("category")?.trim() || undefined;

  if (format !== "csv" && format !== "pdf") {
    return NextResponse.json(
      { error: "Unsupported format. Use csv or pdf." },
      { status: 400 }
    );
  }

  const isoDateRe = /^\d{4}-\d{2}-\d{2}$/;
  if ((from && !isoDateRe.test(from)) || (to && !isoDateRe.test(to))) {
    return NextResponse.json(
      { error: "Invalid date filter format. Use YYYY-MM-DD." },
      { status: 400 }
    );
  }

  const dataset = await fetchReportDataset(
    user.id,
    user.profile.preferred_currency || "USD",
    { from, to, category }
  );

  const dateTag = new Date().toISOString().slice(0, 10);

  if (format === "csv") {
    const csv = generateCsvReport(dataset);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="ledgerlens-expenses-${dateTag}.csv"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const pdfBytes = generatePdfReport({
    dataset,
    userEmail: user.email,
    filters: { from, to, category },
  });

  return new NextResponse(Buffer.from(pdfBytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="ledgerlens-expenses-${dateTag}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
