"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  CopyCheck,
  ExternalLink,
  Globe2,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Scale,
  Trash2,
  X,
} from "lucide-react";
import { EXPENSE_CATEGORIES, formatCurrency } from "@/lib/utils";
import type {
  PolicyViolation,
  ProcessingLog,
  Receipt,
  ReceiptLineItem,
  ValidationWarning,
} from "@/types/database";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  ConfidencePill,
  ReceiptStatusBadge,
} from "@/components/receipts/receipt-status-badge";

interface EditableLineItem {
  description: string;
  quantity: string;
  unit_price: string;
  amount: string;
}

interface ReceiptDetailViewProps {
  initialReceipt: Receipt;
  initialLineItems: ReceiptLineItem[];
  initialLogs: ProcessingLog[];
  initialViolations: PolicyViolation[];
}

function toLineItemDrafts(items: ReceiptLineItem[]): EditableLineItem[] {
  return items.map((item) => ({
    description: item.description,
    quantity: item.quantity !== null ? String(item.quantity) : "",
    unit_price: item.unit_price !== null ? String(item.unit_price) : "",
    amount: item.amount !== null ? String(item.amount) : "",
  }));
}

function parseNullableNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

async function readJsonSafe(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function ReceiptDetailView({
  initialReceipt,
  initialLineItems,
  initialLogs,
  initialViolations,
}: ReceiptDetailViewProps) {
  const router = useRouter();
  const [receipt, setReceipt] = useState(initialReceipt);
  const [lineItems, setLineItems] = useState(initialLineItems);
  const [logs, setLogs] = useState(initialLogs);
  const [violations, setViolations] = useState(initialViolations);

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [refreshingFx, setRefreshingFx] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);

  // Form state for manual correction
  const [merchantDraft, setMerchantDraft] = useState(
    initialReceipt.merchant_name ?? ""
  );
  const [dateDraft, setDateDraft] = useState(
    initialReceipt.transaction_date ?? ""
  );
  const [totalDraft, setTotalDraft] = useState(
    initialReceipt.total_amount !== null
      ? String(initialReceipt.total_amount)
      : ""
  );
  const [currencyDraft, setCurrencyDraft] = useState(
    initialReceipt.original_currency ?? ""
  );
  const [taxDraft, setTaxDraft] = useState(
    initialReceipt.tax_amount !== null ? String(initialReceipt.tax_amount) : ""
  );
  const [categoryDraft, setCategoryDraft] = useState(
    initialReceipt.category ?? "Others"
  );
  const [notesDraft, setNotesDraft] = useState(initialReceipt.notes ?? "");
  const [lineItemDrafts, setLineItemDrafts] = useState<EditableLineItem[]>(() =>
    toLineItemDrafts(initialLineItems)
  );

  const isPdf = receipt.file_mime_type === "application/pdf";
  const fileUrl = `/api/receipts/${receipt.id}/file`;

  const activeWarnings = receipt.validation_warnings.filter((w) => !w.resolved);
  const resolvedWarnings = receipt.validation_warnings.filter((w) => w.resolved);

  function syncDraftsFromReceipt(
    nextReceipt: Receipt,
    nextItems: ReceiptLineItem[]
  ) {
    setMerchantDraft(nextReceipt.merchant_name ?? "");
    setDateDraft(nextReceipt.transaction_date ?? "");
    setTotalDraft(
      nextReceipt.total_amount !== null ? String(nextReceipt.total_amount) : ""
    );
    setCurrencyDraft(nextReceipt.original_currency ?? "");
    setTaxDraft(
      nextReceipt.tax_amount !== null ? String(nextReceipt.tax_amount) : ""
    );
    setCategoryDraft(nextReceipt.category ?? "Others");
    setNotesDraft(nextReceipt.notes ?? "");
    setLineItemDrafts(toLineItemDrafts(nextItems));
  }

  async function handleSaveCorrections(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setActionError(null);
    setSaveSuccess(false);

    const parsedTotal = parseNullableNumber(totalDraft);
    const parsedTax = parseNullableNumber(taxDraft);
    if (totalDraft.trim() && parsedTotal === null) {
      setActionError("Total amount must be a valid number.");
      setSaving(false);
      return;
    }
    if (taxDraft.trim() && parsedTax === null) {
      setActionError("Tax amount must be a valid number.");
      setSaving(false);
      return;
    }

    const cleanedCurrency = currencyDraft.trim().toUpperCase();
    if (cleanedCurrency && !/^[A-Z]{3}$/.test(cleanedCurrency)) {
      setActionError("Currency must be a 3-letter ISO code (e.g. USD, INR, EUR).");
      setSaving(false);
      return;
    }

    const cleanedItems = lineItemDrafts
      .filter((item) => item.description.trim().length > 0)
      .map((item) => ({
        description: item.description.trim(),
        quantity: parseNullableNumber(item.quantity),
        unit_price: parseNullableNumber(item.unit_price),
        amount: parseNullableNumber(item.amount),
      }));

    try {
      const res = await fetch(`/api/receipts/${receipt.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          merchant_name: merchantDraft.trim() || null,
          transaction_date: dateDraft.trim() || null,
          total_amount: parsedTotal,
          original_currency: cleanedCurrency || null,
          tax_amount: parsedTax,
          category: categoryDraft || null,
          notes: notesDraft.trim() || null,
          line_items: cleanedItems,
        }),
      });

      const payload = await readJsonSafe(res);
      if (!res.ok) {
        setActionError(
          (payload.error as string) || "Failed to save manual corrections."
        );
        return;
      }

      setReceipt(payload.receipt as Receipt);
      setLineItems((payload.lineItems as ReceiptLineItem[]) ?? []);
      setLogs((payload.logs as ProcessingLog[]) ?? []);
      if (payload.violations) {
        setViolations(payload.violations as PolicyViolation[]);
      }
      syncDraftsFromReceipt(
        payload.receipt as Receipt,
        (payload.lineItems as ReceiptLineItem[]) ?? []
      );
      setEditing(false);
      setSaveSuccess(true);
      router.refresh();
    } catch {
      setActionError("Network error while saving corrections.");
    } finally {
      setSaving(false);
    }
  }

  async function handleWarningAction(
    warning: ValidationWarning,
    action: "resolve" | "reopen"
  ) {
    const warningId = warning.id || warning.code;
    setResolvingId(warningId);
    setActionError(null);
    try {
      const res = await fetch(`/api/receipts/${receipt.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          warning_action: {
            action,
            warning_id: warningId,
          },
        }),
      });
      const payload = await readJsonSafe(res);
      if (!res.ok) {
        setActionError(
          (payload.error as string) || "Could not update warning status."
        );
        return;
      }
      setReceipt(payload.receipt as Receipt);
      setLineItems((payload.lineItems as ReceiptLineItem[]) ?? []);
      setLogs((payload.logs as ProcessingLog[]) ?? []);
      router.refresh();
    } catch {
      setActionError("Network error while updating warning status.");
    } finally {
      setResolvingId(null);
    }
  }

  async function handleRetry() {
    setRetrying(true);
    setActionError(null);
    setSaveSuccess(false);
    try {
      const res = await fetch(`/api/receipts/${receipt.id}/reprocess`, {
        method: "POST",
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setActionError(err.error || "Retry extraction failed.");
        return;
      }

      const detailRes = await fetch(`/api/receipts/${receipt.id}`);
      if (detailRes.ok) {
        const detail = await readJsonSafe(detailRes);
        if (detail.receipt) {
          setReceipt(detail.receipt as Receipt);
          setLineItems((detail.lineItems as ReceiptLineItem[]) ?? []);
          setLogs((detail.logs as ProcessingLog[]) ?? []);
          setViolations((detail.violations as PolicyViolation[]) ?? []);
          syncDraftsFromReceipt(
            detail.receipt as Receipt,
            (detail.lineItems as ReceiptLineItem[]) ?? []
          );
        }
      }
      router.refresh();
    } catch {
      setActionError("Network error while retrying extraction.");
    } finally {
      setRetrying(false);
    }
  }

  async function handleRefreshFx() {
    setRefreshingFx(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/receipts/${receipt.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_fx: true }),
      });
      const payload = await readJsonSafe(res);
      if (!res.ok) {
        setActionError(
          (payload.error as string) || "Could not refresh FX rate."
        );
        return;
      }
      setReceipt(payload.receipt as Receipt);
      setLineItems((payload.lineItems as ReceiptLineItem[]) ?? []);
      setLogs((payload.logs as ProcessingLog[]) ?? []);
      if (payload.violations) {
        setViolations(payload.violations as PolicyViolation[]);
      }
      router.refresh();
    } catch {
      setActionError("Network error while refreshing FX rate.");
    } finally {
      setRefreshingFx(false);
    }
  }

  async function handleViolationStatus(
    violationId: string,
    status: "open" | "acknowledged" | "dismissed"
  ) {
    setResolvingId(violationId);
    setActionError(null);
    try {
      const res = await fetch(`/api/policies/violations/${violationId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const payload = await readJsonSafe(res);
      if (!res.ok) {
        setActionError(
          (payload.error as string) || "Could not update policy violation."
        );
        return;
      }
      setViolations((prev) =>
        prev.map((v) =>
          v.id === violationId ? (payload.violation as PolicyViolation) : v
        )
      );
      router.refresh();
    } catch {
      setActionError("Network error while updating policy violation.");
    } finally {
      setResolvingId(null);
    }
  }

  async function handleDelete() {
    if (!window.confirm("Permanently delete this receipt and its file?")) {
      return;
    }
    setDeleting(true);
    try {
      const res = await fetch(`/api/receipts/${receipt.id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        router.push("/receipts");
        router.refresh();
      } else {
        setActionError("Could not delete receipt.");
      }
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <Link
            href="/receipts"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to receipts
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
              {receipt.merchant_name ?? "Unidentified merchant"}
            </h1>
            <ReceiptStatusBadge status={receipt.status} />
            {receipt.is_manually_corrected && (
              <Badge variant="lavender">Manually edited</Badge>
            )}
            {receipt.is_duplicate_of && (
              <Badge variant="peach">
                <CopyCheck className="h-3 w-3" />
                Possible duplicate
              </Badge>
            )}
          </div>
          <p className="text-xs text-zinc-500 font-mono">
            {receipt.file_name} · {(receipt.file_size_bytes / 1024).toFixed(1)}{" "}
            KB · Source: {receipt.source}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant={editing ? "secondary" : "outline"}
            size="sm"
            onClick={() => {
              if (editing) {
                syncDraftsFromReceipt(receipt, lineItems);
              }
              setEditing((v) => !v);
            }}
            disabled={saving || retrying || deleting}
          >
            {editing ? (
              <>
                <X className="h-4 w-4" />
                Cancel edit
              </>
            ) : (
              <>
                <Pencil className="h-4 w-4" />
                Edit fields
              </>
            )}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleRetry}
            disabled={retrying || deleting || saving}
          >
            {retrying ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RotateCcw className="h-4 w-4" />
            )}
            Retry extraction
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={handleDelete}
            disabled={retrying || deleting || saving}
          >
            <Trash2 className="h-4 w-4" />
            Delete
          </Button>
        </div>
      </div>

      {actionError && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Action failed</AlertTitle>
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      )}

      {saveSuccess && (
        <Alert variant="success">
          <CheckCircle2 className="h-4 w-4" />
          <AlertTitle>Corrections saved</AlertTitle>
          <AlertDescription>
            Updated values were saved to PostgreSQL and deterministic validation
            checks were re-run. Original AI output remains preserved below.
          </AlertDescription>
        </Alert>
      )}

      {/* Spending Policy Violations Panel */}
      {violations.length > 0 && (
        <Card className="border-red-200/80">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Scale className="h-4 w-4 text-red-600" />
                <CardTitle>
                  Spending Policy Violations (
                  {violations.filter((v) => v.status === "open").length} open)
                </CardTitle>
              </div>
              <Button asChild variant="outline" size="sm">
                <Link href="/policies">Manage policies</Link>
              </Button>
            </div>
            <CardDescription>
              Evaluated deterministically against your active spending rules.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {violations.map((v) => {
              const curr = v.currency ?? receipt.reporting_currency ?? "USD";
              const isOpen = v.status === "open";
              return (
                <div
                  key={v.id}
                  className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border p-3.5 text-xs ${
                    isOpen
                      ? "border-red-200 bg-red-50/60 text-red-950"
                      : "border-zinc-200 bg-zinc-50/70 text-zinc-600"
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{v.policy_name}</span>
                      <Badge
                        variant={isOpen ? "danger" : "outline"}
                        className="text-[10px]"
                      >
                        {v.status}
                      </Badge>
                    </div>
                    <p>{v.violated_condition}</p>
                    <div className="flex flex-wrap gap-4 font-mono text-[11px] pt-0.5">
                      {v.actual_amount !== null && (
                        <span>
                          Actual: <strong>{formatCurrency(v.actual_amount, curr)}</strong>
                        </span>
                      )}
                      {v.allowed_limit !== null && (
                        <span>
                          Limit: <strong>{formatCurrency(v.allowed_limit, curr)}</strong>
                        </span>
                      )}
                      {v.exceeded_amount !== null && v.exceeded_amount > 0 && (
                        <span className="text-red-700">
                          Exceeded by:{" "}
                          <strong>{formatCurrency(v.exceeded_amount, curr)}</strong>
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {isOpen ? (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={resolvingId === v.id}
                          onClick={() =>
                            handleViolationStatus(v.id, "acknowledged")
                          }
                          className="bg-white"
                        >
                          Acknowledge
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={resolvingId === v.id}
                          onClick={() =>
                            handleViolationStatus(v.id, "dismissed")
                          }
                        >
                          Dismiss
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={resolvingId === v.id}
                        onClick={() => handleViolationStatus(v.id, "open")}
                      >
                        Reopen
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* Validation & Duplicate Review Panel */}
      {(activeWarnings.length > 0 || resolvedWarnings.length > 0) && (
        <Card className="border-zinc-200/90">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle
                  className={`h-4 w-4 ${
                    activeWarnings.length > 0
                      ? "text-amber-600"
                      : "text-emerald-600"
                  }`}
                />
                <CardTitle>
                  Validation &amp; Error Checks (
                  {activeWarnings.length} open
                  {resolvedWarnings.length > 0
                    ? `, ${resolvedWarnings.length} resolved`
                    : ""}
                  )
                </CardTitle>
              </div>
              {activeWarnings.length === 0 && (
                <Badge variant="mint">All warnings resolved</Badge>
              )}
            </div>
            <CardDescription>
              Automated checks never silently alter extracted amounts. Edit
              incorrect values or mark reviewed warnings as resolved.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {activeWarnings.map((w, idx) => {
              const wId = w.id || w.code;
              const isBusy = resolvingId === wId;
              return (
                <div
                  key={`${wId}-${idx}`}
                  className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border p-3.5 text-xs ${
                    w.severity === "error"
                      ? "border-red-200 bg-red-50/70 text-red-900"
                      : w.severity === "warning"
                        ? "border-[#ffedd5] bg-[#fff7ed]/80 text-[#9a3412]"
                        : "border-[#dbeafe] bg-[#eff6ff]/80 text-[#1e3a8a]"
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[10px] font-semibold uppercase tracking-wide">
                        {w.code}
                      </span>
                      {w.field && (
                        <span className="rounded bg-white/70 px-1.5 py-0.5 font-mono text-[10px]">
                          {w.field}
                        </span>
                      )}
                    </div>
                    <p className="leading-relaxed">{w.message}</p>
                    {w.related_receipt_id && (
                      <Link
                        href={`/receipts/${w.related_receipt_id}`}
                        className="inline-flex items-center gap-1 font-medium underline underline-offset-4"
                      >
                        Inspect matching receipt
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                    )}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isBusy}
                    onClick={() => handleWarningAction(w, "resolve")}
                    className="shrink-0 bg-white"
                  >
                    {isBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    )}
                    Mark resolved
                  </Button>
                </div>
              );
            })}

            {resolvedWarnings.map((w, idx) => {
              const wId = w.id || w.code;
              const isBusy = resolvingId === wId;
              return (
                <div
                  key={`resolved-${wId}-${idx}`}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-zinc-200/70 bg-zinc-50/70 px-3.5 py-2.5 text-xs text-zinc-500"
                >
                  <div>
                    <span className="font-mono text-[10px] font-medium text-emerald-700 mr-2">
                      RESOLVED · {w.code}
                    </span>
                    <span>{w.message}</span>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleWarningAction(w, "reopen")}
                    className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900 underline underline-offset-4 shrink-0 cursor-pointer"
                  >
                    Reopen
                  </button>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Original Document Preview */}
        <Card className="lg:col-span-5 overflow-hidden h-fit">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle>Original Document</CardTitle>
              <CardDescription className="font-mono text-[11px]">
                SHA-256: {receipt.file_hash.slice(0, 14)}...
              </CardDescription>
            </div>
            <Button asChild variant="ghost" size="sm">
              <a href={fileUrl} target="_blank" rel="noreferrer">
                Open
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </Button>
          </CardHeader>
          <CardContent>
            <div className="overflow-hidden rounded-xl border border-zinc-200 bg-zinc-50">
              {isPdf ? (
                <iframe
                  src={fileUrl}
                  title={receipt.file_name}
                  className="h-[520px] w-full"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={fileUrl}
                  alt={receipt.file_name}
                  className="max-h-[560px] w-full object-contain"
                />
              )}
            </div>
          </CardContent>
        </Card>

        {/* Right: Structured Fields / Manual Correction Form */}
        <div className="lg:col-span-7 space-y-6">
          {editing ? (
            <form onSubmit={handleSaveCorrections} className="space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle>Correct Extracted Fields</CardTitle>
                  <CardDescription>
                    Edit any misread or missing fields. Validation checks will
                    re-run automatically on save.
                  </CardDescription>
                </CardHeader>
                <CardContent className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="merchant">Merchant Name</Label>
                    <Input
                      id="merchant"
                      value={merchantDraft}
                      onChange={(e) => setMerchantDraft(e.target.value)}
                      placeholder="Leave empty for null"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="date">Transaction Date</Label>
                    <Input
                      id="date"
                      type="date"
                      value={dateDraft}
                      onChange={(e) => setDateDraft(e.target.value)}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="total">Total Amount</Label>
                    <Input
                      id="total"
                      type="number"
                      step="0.01"
                      value={totalDraft}
                      onChange={(e) => setTotalDraft(e.target.value)}
                      placeholder="0.00"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="tax">Tax Amount</Label>
                    <Input
                      id="tax"
                      type="number"
                      step="0.01"
                      value={taxDraft}
                      onChange={(e) => setTaxDraft(e.target.value)}
                      placeholder="0.00"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="currency">Currency (3-letter ISO)</Label>
                    <Input
                      id="currency"
                      maxLength={3}
                      value={currencyDraft}
                      onChange={(e) =>
                        setCurrencyDraft(e.target.value.toUpperCase())
                      }
                      placeholder="USD, INR, EUR..."
                      className="font-mono uppercase"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="category">Category</Label>
                    <Select
                      value={categoryDraft}
                      onValueChange={setCategoryDraft}
                    >
                      <SelectTrigger id="category">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {EXPENSE_CATEGORIES.map((cat) => (
                          <SelectItem key={cat} value={cat}>
                            {cat}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="notes">Notes</Label>
                    <Input
                      id="notes"
                      value={notesDraft}
                      onChange={(e) => setNotesDraft(e.target.value)}
                      placeholder="Optional memo or reimbursement note"
                    />
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <div>
                    <CardTitle>Edit Line Items</CardTitle>
                    <CardDescription>
                      Adjust line items to verify totals and taxes.
                    </CardDescription>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setLineItemDrafts((prev) => [
                        ...prev,
                        {
                          description: "",
                          quantity: "1",
                          unit_price: "",
                          amount: "",
                        },
                      ])
                    }
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add item
                  </Button>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  {lineItemDrafts.length === 0 ? (
                    <p className="text-xs text-zinc-500">
                      No line items. Click &ldquo;Add item&rdquo; to enter one.
                    </p>
                  ) : (
                    lineItemDrafts.map((item, idx) => (
                      <div
                        key={idx}
                        className="grid gap-2 sm:grid-cols-12 items-center rounded-xl border border-zinc-200/70 bg-[#fcfcfd] p-2.5"
                      >
                        <Input
                          className="sm:col-span-5 h-8.5 text-xs"
                          placeholder="Description"
                          value={item.description}
                          onChange={(e) =>
                            setLineItemDrafts((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? { ...row, description: e.target.value }
                                  : row
                              )
                            )
                          }
                        />
                        <Input
                          className="sm:col-span-2 h-8.5 text-xs font-mono"
                          type="number"
                          step="any"
                          placeholder="Qty"
                          value={item.quantity}
                          onChange={(e) =>
                            setLineItemDrafts((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? { ...row, quantity: e.target.value }
                                  : row
                              )
                            )
                          }
                        />
                        <Input
                          className="sm:col-span-2 h-8.5 text-xs font-mono"
                          type="number"
                          step="0.01"
                          placeholder="Unit"
                          value={item.unit_price}
                          onChange={(e) =>
                            setLineItemDrafts((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? { ...row, unit_price: e.target.value }
                                  : row
                              )
                            )
                          }
                        />
                        <Input
                          className="sm:col-span-2 h-8.5 text-xs font-mono"
                          type="number"
                          step="0.01"
                          placeholder="Amount"
                          value={item.amount}
                          onChange={(e) =>
                            setLineItemDrafts((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? { ...row, amount: e.target.value }
                                  : row
                              )
                            )
                          }
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setLineItemDrafts((prev) =>
                              prev.filter((_, i) => i !== idx)
                            )
                          }
                          className="sm:col-span-1 flex items-center justify-center rounded-lg p-1.5 text-zinc-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                          aria-label="Remove line item"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))
                  )}

                  <div className="pt-3 flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        syncDraftsFromReceipt(receipt, lineItems);
                        setEditing(false);
                      }}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" size="sm" disabled={saving}>
                      {saving ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Saving...
                        </>
                      ) : (
                        <>
                          <Save className="h-4 w-4" />
                          Save corrections
                        </>
                      )}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </form>
          ) : (
            <>
              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <Globe2 className="h-4 w-4 text-[#1d4ed8]" />
                      <CardTitle>Historical Currency Conversion</CardTitle>
                    </div>
                    <CardDescription>
                      Calculated deterministically via historical FX APIs (never
                      guessed by AI).
                    </CardDescription>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleRefreshFx}
                    disabled={refreshingFx}
                  >
                    {refreshingFx ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RotateCcw className="h-3.5 w-3.5" />
                    )}
                    Refresh FX
                  </Button>
                </CardHeader>
                <CardContent className="grid gap-3 sm:grid-cols-3 text-xs">
                  <div className="rounded-xl border border-zinc-200/70 bg-[#fcfcfd] p-3.5">
                    <span className="text-[11px] text-zinc-500">
                      Original Amount
                    </span>
                    <p className="mt-1 text-base font-semibold font-mono tabular-nums text-zinc-900">
                      {receipt.total_amount !== null
                        ? formatCurrency(
                            receipt.total_amount,
                            receipt.original_currency ?? "USD"
                          )
                        : "—"}
                    </p>
                  </div>

                  <div className="rounded-xl border border-[#d1fae5] bg-[#ecfdf5]/60 p-3.5">
                    <span className="text-[11px] text-[#047857]">
                      Converted ({receipt.reporting_currency ?? "USD"})
                    </span>
                    <p className="mt-1 text-base font-semibold font-mono tabular-nums text-[#047857]">
                      {receipt.converted_amount !== null
                        ? formatCurrency(
                            receipt.converted_amount,
                            receipt.reporting_currency ?? "USD"
                          )
                        : "Unavailable"}
                    </p>
                  </div>

                  <div className="rounded-xl border border-zinc-200/70 bg-[#fcfcfd] p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-zinc-500">
                        Exchange Rate
                      </span>
                      {receipt.is_fallback_rate ? (
                        <Badge variant="peach" className="text-[10px] px-1.5 py-0">
                          Fallback
                        </Badge>
                      ) : receipt.exchange_rate !== null ? (
                        <Badge variant="mint" className="text-[10px] px-1.5 py-0">
                          Exact
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-1 text-sm font-semibold font-mono tabular-nums text-zinc-900">
                      {receipt.exchange_rate !== null
                        ? receipt.exchange_rate.toFixed(6)
                        : "—"}
                    </p>
                    <p className="mt-0.5 text-[10px] font-mono text-zinc-500">
                      {receipt.exchange_rate_date ?? "No date"} ·{" "}
                      {receipt.rate_source ?? "unconverted"}
                    </p>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <div>
                    <CardTitle>Extracted Financial Data</CardTitle>
                    <CardDescription>
                      Unreadable fields remain null with per-field confidence
                      scores.
                    </CardDescription>
                  </div>
                </CardHeader>
                <CardContent className="grid gap-4 sm:grid-cols-2">
                  <div className="rounded-xl border border-zinc-200/70 bg-[#fcfcfd] p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-zinc-500">
                        Merchant
                      </span>
                      <ConfidencePill
                        score={receipt.confidence_scores?.merchant}
                      />
                    </div>
                    <p className="mt-1 text-sm font-semibold text-zinc-900">
                      {receipt.merchant_name ?? (
                        <span className="text-zinc-400 font-normal">null</span>
                      )}
                    </p>
                  </div>

                  <div className="rounded-xl border border-zinc-200/70 bg-[#fcfcfd] p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-zinc-500">
                        Transaction Date
                      </span>
                      <ConfidencePill score={receipt.confidence_scores?.date} />
                    </div>
                    <p className="mt-1 text-sm font-semibold font-mono text-zinc-900">
                      {receipt.transaction_date ?? (
                        <span className="text-zinc-400 font-normal">null</span>
                      )}
                    </p>
                  </div>

                  <div className="rounded-xl border border-zinc-200/70 bg-[#fcfcfd] p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-zinc-500">
                        Total Amount
                      </span>
                      <ConfidencePill score={receipt.confidence_scores?.total} />
                    </div>
                    <p className="mt-1 text-base font-semibold font-mono tabular-nums text-zinc-900">
                      {receipt.total_amount !== null ? (
                        formatCurrency(
                          receipt.total_amount,
                          receipt.original_currency ?? "USD"
                        )
                      ) : (
                        <span className="text-zinc-400 font-normal text-sm">
                          null
                        </span>
                      )}
                    </p>
                  </div>

                  <div className="rounded-xl border border-zinc-200/70 bg-[#fcfcfd] p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-zinc-500">
                        Tax Amount
                      </span>
                      <ConfidencePill score={receipt.confidence_scores?.tax} />
                    </div>
                    <p className="mt-1 text-base font-semibold font-mono tabular-nums text-zinc-900">
                      {receipt.tax_amount !== null ? (
                        formatCurrency(
                          receipt.tax_amount,
                          receipt.original_currency ?? "USD"
                        )
                      ) : (
                        <span className="text-zinc-400 font-normal text-sm">
                          null
                        </span>
                      )}
                    </p>
                  </div>

                  <div className="rounded-xl border border-zinc-200/70 bg-[#fcfcfd] p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-zinc-500">
                        Currency
                      </span>
                      <ConfidencePill
                        score={receipt.confidence_scores?.currency}
                      />
                    </div>
                    <p className="mt-1 text-sm font-semibold font-mono text-zinc-900">
                      {receipt.original_currency ?? (
                        <span className="text-zinc-400 font-normal">null</span>
                      )}
                    </p>
                  </div>

                  <div className="rounded-xl border border-zinc-200/70 bg-[#fcfcfd] p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-zinc-500">
                        Category
                      </span>
                      <ConfidencePill
                        score={receipt.confidence_scores?.category}
                      />
                    </div>
                    <p className="mt-1 text-sm font-semibold text-zinc-900">
                      {receipt.category ?? (
                        <span className="text-zinc-400 font-normal">null</span>
                      )}
                    </p>
                  </div>

                  {receipt.notes && (
                    <div className="rounded-xl border border-zinc-200/70 bg-[#fcfcfd] p-3.5 sm:col-span-2">
                      <span className="text-[11px] text-zinc-500">Notes</span>
                      <p className="mt-1 text-xs text-zinc-800">
                        {receipt.notes}
                      </p>
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Line Items ({lineItems.length})</CardTitle>
                </CardHeader>
                <CardContent>
                  {lineItems.length === 0 ? (
                    <p className="text-xs text-zinc-500">
                      No individual line items extracted from this receipt.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-zinc-200 text-left text-zinc-500">
                            <th className="pb-2 font-medium">Description</th>
                            <th className="pb-2 font-medium text-right">Qty</th>
                            <th className="pb-2 font-medium text-right">
                              Unit
                            </th>
                            <th className="pb-2 font-medium text-right">
                              Amount
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100">
                          {lineItems.map((item) => (
                            <tr key={item.id}>
                              <td className="py-2.5 pr-3 text-zinc-800">
                                {item.description}
                              </td>
                              <td className="py-2.5 text-right font-mono tabular-nums text-zinc-500">
                                {item.quantity ?? "—"}
                              </td>
                              <td className="py-2.5 text-right font-mono tabular-nums text-zinc-500">
                                {item.unit_price !== null
                                  ? formatCurrency(
                                      item.unit_price,
                                      receipt.original_currency ?? "USD"
                                    )
                                  : "—"}
                              </td>
                              <td className="py-2.5 text-right font-mono tabular-nums font-medium text-zinc-900">
                                {item.amount !== null
                                  ? formatCurrency(
                                      item.amount,
                                      receipt.original_currency ?? "USD"
                                    )
                                  : "—"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Processing Audit Log</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {logs.length === 0 ? (
                <p className="text-xs text-zinc-500">No logs recorded yet.</p>
              ) : (
                logs.map((log) => (
                  <div
                    key={log.id}
                    className="flex items-start justify-between gap-3 rounded-xl border border-zinc-100 bg-[#fcfcfd] px-3 py-2 text-xs"
                  >
                    <div className="flex items-start gap-2">
                      <CheckCircle2 className="h-3.5 w-3.5 mt-0.5 text-zinc-400 shrink-0" />
                      <div>
                        <span className="font-mono font-medium text-zinc-700">
                          [{log.stage}]
                        </span>{" "}
                        <span className="text-zinc-600">{log.message}</span>
                      </div>
                    </div>
                    <Badge variant="outline" className="text-[10px] shrink-0">
                      {log.status}
                    </Badge>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          {(receipt.raw_ocr_text || receipt.raw_ai_json) && (
            <Card>
              <CardHeader>
                <CardTitle>Original AI &amp; OCR Snapshot</CardTitle>
                <CardDescription>
                  Preserved unchanged for auditability even after manual
                  corrections.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {receipt.raw_ai_json && (
                  <div>
                    <p className="mb-1.5 text-[11px] font-medium text-zinc-500">
                      Gemini Structured Output
                    </p>
                    <pre className="max-h-56 overflow-auto rounded-xl border border-zinc-200 bg-zinc-50 p-3 font-mono text-[11px] text-zinc-700">
                      {JSON.stringify(receipt.raw_ai_json, null, 2)}
                    </pre>
                  </div>
                )}
                {receipt.raw_ocr_text && (
                  <div>
                    <p className="mb-1.5 text-[11px] font-medium text-zinc-500">
                      OCR Text Layer
                    </p>
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-xl border border-zinc-200 bg-zinc-50 p-3 font-mono text-[11px] text-zinc-700">
                      {receipt.raw_ocr_text}
                    </pre>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
