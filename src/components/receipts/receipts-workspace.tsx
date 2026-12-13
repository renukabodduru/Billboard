"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CopyCheck,
  ExternalLink,
  FileText,
  Globe2,
  Loader2,
  ReceiptText,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import { EXPENSE_CATEGORIES, formatCurrency } from "@/lib/utils";
import type { Receipt } from "@/types/database";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ReceiptUploader } from "@/components/receipts/receipt-uploader";
import {
  ConfidencePill,
  ReceiptStatusBadge,
} from "@/components/receipts/receipt-status-badge";

interface ReceiptsWorkspaceProps {
  initialReceipts: Receipt[];
  geminiConfigured: boolean;
  reportingCurrency: string;
}

export function ReceiptsWorkspace({
  initialReceipts,
  geminiConfigured,
  reportingCurrency,
}: ReceiptsWorkspaceProps) {
  const [receipts, setReceipts] = useState<Receipt[]>(initialReceipts);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [loadingList, setLoadingList] = useState(false);
  const [reconverting, setReconverting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const fetchReceipts = useCallback(async () => {
    setLoadingList(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set("q", search.trim());
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (categoryFilter !== "all") params.set("category", categoryFilter);

      const response = await fetch(`/api/receipts?${params.toString()}`);
      if (response.ok) {
        const data = await response.json();
        setReceipts(data.receipts ?? []);
      } else {
        const err = await response.json().catch(() => ({}));
        setActionError(err.error || "Failed to load receipts.");
      }
    } catch {
      setActionError("Network error while loading receipts.");
    } finally {
      setLoadingList(false);
    }
  }, [search, statusFilter, categoryFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchReceipts();
    }, 220);
    return () => clearTimeout(timer);
  }, [fetchReceipts]);

  async function handleRetry(id: string) {
    setBusyId(id);
    setActionError(null);
    try {
      const response = await fetch(`/api/receipts/${id}/reprocess`, {
        method: "POST",
      });
      if (response.ok) {
        await fetchReceipts();
      } else {
        const err = await response.json().catch(() => ({}));
        setActionError(err.error || "Failed to retry AI extraction.");
      }
    } catch {
      setActionError("Network error while retrying AI extraction.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(id: string) {
    if (!window.confirm("Delete this receipt and its stored original file?")) {
      return;
    }
    setBusyId(id);
    setActionError(null);
    try {
      const response = await fetch(`/api/receipts/${id}`, {
        method: "DELETE",
      });
      if (response.ok) {
        setReceipts((prev) => prev.filter((r) => r.id !== id));
      } else {
        const err = await response.json().catch(() => ({}));
        setActionError(err.error || "Could not delete receipt.");
      }
    } catch {
      setActionError("Network error while deleting receipt.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleReconvertAll() {
    setReconverting(true);
    setActionError(null);
    try {
      const response = await fetch("/api/receipts/reconvert", {
        method: "POST",
      });
      if (response.ok) {
        await fetchReceipts();
      } else {
        const err = await response.json().catch(() => ({}));
        setActionError(err.error || "Could not refresh FX conversions.");
      }
    } catch {
      setActionError("Network error while refreshing FX conversions.");
    } finally {
      setReconverting(false);
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
              Receipts &amp; Validation
            </h1>
            <Badge variant="blue">Stage 2–4</Badge>
          </div>
          <p className="mt-1 text-sm text-zinc-500">
            Upload images or PDFs, review duplicates &amp; arithmetic warnings,
            and inspect historical FX conversions to {reportingCurrency}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleReconvertAll}
            disabled={reconverting}
          >
            {reconverting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Globe2 className="h-3.5 w-3.5" />
            )}
            Refresh FX ({reportingCurrency})
          </Button>
          <button
            type="button"
            onClick={() =>
              setStatusFilter((prev) =>
                prev === "needs_review" ? "all" : "needs_review"
              )
            }
            className="cursor-pointer"
          >
            <Badge
              variant={
                statusFilter === "needs_review" ? "peach" : "outline"
              }
              className="px-3 py-1"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              Needs review (
              {receipts.filter((r) => r.needs_review).length})
            </Badge>
          </button>
        </div>
      </div>

      <ReceiptUploader
        geminiConfigured={geminiConfigured}
        onUploadComplete={() => {
          void fetchReceipts();
        }}
      />

      {actionError && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Action failed</AlertTitle>
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="gap-4 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="flex items-center gap-2">
            Receipt History
            <span className="font-mono text-xs font-normal text-zinc-400">
              ({receipts.length})
            </span>
          </CardTitle>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <Input
                placeholder="Search merchant or file..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9 h-9 text-xs"
              />
            </div>

            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="h-9 w-36 text-xs">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="processed">Processed</SelectItem>
                <SelectItem value="needs_review">Needs review</SelectItem>
                <SelectItem value="failed">Failed</SelectItem>
                <SelectItem value="processing">Processing</SelectItem>
              </SelectContent>
            </Select>

            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="h-9 w-40 text-xs">
                <SelectValue placeholder="Category" />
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
        </CardHeader>

        <CardContent>
          {loadingList && receipts.length === 0 ? (
            <div className="py-12 text-center text-sm text-zinc-500">
              Loading receipts...
            </div>
          ) : receipts.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-200 bg-[#fcfcfd] py-12 px-6 text-center">
              <ReceiptText className="mx-auto h-8 w-8 text-zinc-300" />
              <p className="mt-3 text-sm font-medium text-zinc-800">
                No matching receipts found
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                Drop receipt images or PDFs above to run OCR and Gemini
                structured extraction.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-zinc-100">
              {receipts.map((receipt) => {
                const isPdf = receipt.file_mime_type === "application/pdf";
                const isBusy = busyId === receipt.id;

                return (
                  <div
                    key={receipt.id}
                    className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <Link
                        href={`/receipts/${receipt.id}`}
                        className="shrink-0 overflow-hidden rounded-xl border border-zinc-200 bg-zinc-50 h-12 w-12 flex items-center justify-center hover:border-zinc-300 transition-colors"
                      >
                        {isPdf ? (
                          <FileText className="h-5 w-5 text-[#6d28d9]" />
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={`/api/receipts/${receipt.id}/file`}
                            alt={receipt.file_name}
                            className="h-full w-full object-cover"
                          />
                        )}
                      </Link>

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/receipts/${receipt.id}`}
                            className="truncate text-sm font-semibold text-zinc-900 hover:underline underline-offset-4"
                          >
                            {receipt.merchant_name ?? "Unidentified merchant"}
                          </Link>
                          <ReceiptStatusBadge status={receipt.status} />
                          {receipt.is_duplicate_of && (
                            <Badge variant="peach" className="text-[11px]">
                              <CopyCheck className="h-3 w-3" />
                              Duplicate
                            </Badge>
                          )}
                          {receipt.is_manually_corrected && (
                            <Badge variant="lavender" className="text-[11px]">
                              Edited
                            </Badge>
                          )}
                          {receipt.validation_warnings.filter((w) => !w.resolved)
                            .length > 0 && (
                            <Badge variant="outline" className="text-[11px] text-amber-700 border-amber-200 bg-amber-50/50">
                              {
                                receipt.validation_warnings.filter(
                                  (w) => !w.resolved
                                ).length
                              }{" "}
                              warning(s)
                            </Badge>
                          )}
                          {receipt.category && (
                            <Badge variant="outline" className="text-[11px]">
                              {receipt.category}
                            </Badge>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-xs text-zinc-500 font-mono">
                          {receipt.transaction_date ?? "No date"} ·{" "}
                          {receipt.file_name}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                      <div className="text-left sm:text-right">
                        <p className="text-sm font-semibold font-mono tabular-nums text-zinc-900">
                          {receipt.converted_amount !== null
                            ? formatCurrency(
                                receipt.converted_amount,
                                receipt.reporting_currency ?? reportingCurrency
                              )
                            : receipt.total_amount !== null
                              ? formatCurrency(
                                  receipt.total_amount,
                                  receipt.original_currency ?? reportingCurrency
                                )
                              : "—"}
                        </p>
                        {receipt.total_amount !== null &&
                          receipt.original_currency &&
                          receipt.original_currency !==
                            (receipt.reporting_currency ?? reportingCurrency) && (
                            <p className="text-[11px] font-mono tabular-nums text-zinc-500">
                              Orig:{" "}
                              {formatCurrency(
                                receipt.total_amount,
                                receipt.original_currency
                              )}
                              {receipt.is_fallback_rate ? " (fallback FX)" : ""}
                            </p>
                          )}
                        <div className="mt-0.5 flex items-center sm:justify-end gap-1.5 text-[11px] text-zinc-400">
                          <span>Total conf:</span>
                          <ConfidencePill
                            score={receipt.confidence_scores?.total}
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-1">
                        {(receipt.status === "failed" ||
                          receipt.status === "needs_review") && (
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            title="Retry AI extraction"
                            disabled={isBusy}
                            onClick={() => handleRetry(receipt.id)}
                          >
                            {isBusy ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <RotateCcw className="h-4 w-4" />
                            )}
                          </Button>
                        )}
                        <Button
                          asChild
                          variant="ghost"
                          size="icon"
                          title="Inspect receipt"
                        >
                          <Link href={`/receipts/${receipt.id}`}>
                            <ExternalLink className="h-4 w-4" />
                          </Link>
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          title="Delete receipt"
                          disabled={isBusy}
                          className="text-zinc-400 hover:text-red-600 hover:bg-red-50"
                          onClick={() => handleDelete(receipt.id)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
