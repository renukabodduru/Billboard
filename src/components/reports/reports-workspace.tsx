"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  FileText,
  FilterX,
  Loader2,
} from "lucide-react";
import type { ReportDataset } from "@/lib/reports/export";
import { EXPENSE_CATEGORIES, formatCurrency } from "@/lib/utils";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

interface ReportsWorkspaceProps {
  initialDataset: ReportDataset;
}

export function ReportsWorkspace({ initialDataset }: ReportsWorkspaceProps) {
  const [dataset, setDataset] = useState<ReportDataset>(initialDataset);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [category, setCategory] = useState("all");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const buildQueryString = useCallback(
    (extra?: Record<string, string>) => {
      const params = new URLSearchParams();
      if (fromDate) params.set("from", fromDate);
      if (toDate) params.set("to", toDate);
      if (category !== "all") params.set("category", category);
      if (extra) {
        for (const [k, v] of Object.entries(extra)) {
          params.set(k, v);
        }
      }
      return params.toString();
    },
    [fromDate, toDate, category]
  );

  const refreshPreview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = buildQueryString();
      const res = await fetch(`/api/reports?${qs}`);
      if (res.ok) {
        const json = (await res.json()) as ReportDataset;
        setDataset(json);
      } else {
        const err = await res.json().catch(() => ({}));
        setError(err.error || "Could not refresh report preview.");
      }
    } catch {
      setError("Network error while refreshing report preview.");
    } finally {
      setLoading(false);
    }
  }, [buildQueryString]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void refreshPreview();
    }, 180);
    return () => clearTimeout(timer);
  }, [refreshPreview]);

  const { rows, summary } = dataset;
  const hasFilters = Boolean(fromDate || toDate || category !== "all");

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
              Reports &amp; Export
            </h1>
            <Badge variant="blue">{summary.reportingCurrency}</Badge>
            {loading && (
              <Loader2 className="h-4 w-4 animate-spin text-zinc-400" />
            )}
          </div>
          <p className="mt-1 text-sm text-zinc-500">
            Filter receipts by date and category, preview audit columns, and
            export CSV or PDF expense reports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button asChild variant="outline" size="sm">
            <a
              href={`/api/reports/export?${buildQueryString({ format: "csv" })}`}
            >
              <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
              Export CSV
            </a>
          </Button>
          <Button asChild size="sm">
            <a
              href={`/api/reports/export?${buildQueryString({ format: "pdf" })}`}
            >
              <Download className="h-4 w-4" />
              Export PDF
            </a>
          </Button>
        </div>
      </div>

      {/* Filters */}
      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Preview failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Card>
        <CardContent className="p-4 grid gap-3 sm:grid-cols-4 items-end">
          <div className="space-y-1">
            <Label htmlFor="repFrom">From Date</Label>
            <Input
              id="repFrom"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="h-9 text-xs"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="repTo">To Date</Label>
            <Input
              id="repTo"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="h-9 text-xs"
            />
          </div>

          <div className="space-y-1">
            <Label>Category</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {EXPENSE_CATEGORIES.map((cat) => (
                  <SelectItem key={cat} value={cat}>
                    {cat}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div>
            {hasFilters && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setFromDate("");
                  setToDate("");
                  setCategory("all");
                }}
              >
                <FilterX className="h-4 w-4" />
                Reset filters
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Summary KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-medium">
              Receipts in Report
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold font-mono tabular-nums text-zinc-900">
              {summary.totalReceipts}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-medium">
              Total Converted ({summary.reportingCurrency})
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold font-mono tabular-nums text-zinc-900">
              {formatCurrency(
                summary.totalConverted,
                summary.reportingCurrency
              )}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-medium">
              Estimated Total Tax
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold font-mono tabular-nums text-zinc-900">
              {formatCurrency(
                summary.totalTaxConverted,
                summary.reportingCurrency
              )}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-medium">
              Flagged with Warnings
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold font-mono tabular-nums text-zinc-900">
              {summary.receiptsWithWarnings}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Preview Table */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-[#1d4ed8]" />
            Report Preview ({rows.length} row(s))
          </CardTitle>
          <CardDescription>
            Exact fields included in your exported CSV and PDF reports.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-200 bg-[#fcfcfd] py-12 text-center text-xs text-zinc-500">
              No receipts match the selected date and category filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-zinc-200 text-left text-zinc-500">
                    <th className="pb-2.5 pr-3 font-medium">Merchant</th>
                    <th className="pb-2.5 pr-3 font-medium">Date</th>
                    <th className="pb-2.5 pr-3 font-medium text-right">
                      Original
                    </th>
                    <th className="pb-2.5 pr-3 font-medium text-right">
                      FX Rate
                    </th>
                    <th className="pb-2.5 pr-3 font-medium text-right">
                      Converted
                    </th>
                    <th className="pb-2.5 pr-3 font-medium text-right">Tax</th>
                    <th className="pb-2.5 pr-3 font-medium">Category</th>
                    <th className="pb-2.5 font-medium">Warnings</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {rows.map((r) => {
                    const openWarnings = r.validation_warnings.filter(
                      (w) => !w.resolved
                    );
                    const totalFlags =
                      openWarnings.length + r.open_policy_violations;

                    return (
                      <tr key={r.id} className="hover:bg-zinc-50/70">
                        <td className="py-3 pr-3 font-medium text-zinc-900">
                          <Link
                            href={`/receipts/${r.id}`}
                            className="hover:underline underline-offset-4"
                          >
                            {r.merchant_name ?? r.file_name}
                          </Link>
                        </td>
                        <td className="py-3 pr-3 font-mono text-zinc-500 whitespace-nowrap">
                          {r.transaction_date ?? "—"}
                        </td>
                        <td className="py-3 pr-3 font-mono tabular-nums text-right whitespace-nowrap">
                          {r.total_amount !== null
                            ? formatCurrency(
                                r.total_amount,
                                r.original_currency ?? "USD"
                              )
                            : "—"}
                        </td>
                        <td className="py-3 pr-3 font-mono tabular-nums text-right text-zinc-500 whitespace-nowrap">
                          {r.exchange_rate !== null
                            ? `${r.exchange_rate.toFixed(4)}${
                                r.is_fallback_rate ? "*" : ""
                              }`
                            : "—"}
                        </td>
                        <td className="py-3 pr-3 font-mono tabular-nums text-right font-semibold text-zinc-900 whitespace-nowrap">
                          {r.converted_amount !== null
                            ? formatCurrency(
                                r.converted_amount,
                                r.reporting_currency
                              )
                            : "—"}
                        </td>
                        <td className="py-3 pr-3 font-mono tabular-nums text-right text-zinc-600 whitespace-nowrap">
                          {r.tax_amount !== null
                            ? formatCurrency(
                                r.tax_amount,
                                r.original_currency ?? "USD"
                              )
                            : "—"}
                        </td>
                        <td className="py-3 pr-3 text-zinc-700 whitespace-nowrap">
                          {r.category ?? "Uncategorized"}
                        </td>
                        <td className="py-3">
                          {totalFlags > 0 ? (
                            <Badge variant="peach" className="text-[10px]">
                              {totalFlags} flag(s)
                            </Badge>
                          ) : r.is_fallback_rate ? (
                            <Badge variant="outline" className="text-[10px]">
                              Fallback FX
                            </Badge>
                          ) : (
                            <span className="text-zinc-400">Clean</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
