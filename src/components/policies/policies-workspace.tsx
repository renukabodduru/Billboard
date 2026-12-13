"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Scale,
  Trash2,
} from "lucide-react";
import type { PolicyViolationWithReceipt } from "@/app/api/policies/route";
import {
  EXPENSE_CATEGORIES,
  SUPPORTED_CURRENCIES,
  formatCurrency,
} from "@/lib/utils";
import type { PolicyRuleType, SpendingPolicy } from "@/types/database";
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
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

interface PoliciesWorkspaceProps {
  initialPolicies: SpendingPolicy[];
  initialViolations: PolicyViolationWithReceipt[];
  defaultCurrency: string;
}

const RULE_TYPE_LABELS: Record<PolicyRuleType, string> = {
  max_transaction: "Per-Receipt Maximum",
  category_max_transaction: "Category Per-Receipt Limit",
  weekly_limit: "Weekly Total Limit",
  monthly_limit: "Monthly Total Limit",
  category_monthly_limit: "Category Monthly Limit",
  prohibited_keyword: "Prohibited Item / Keyword",
};

export function PoliciesWorkspace({
  initialPolicies,
  initialViolations,
  defaultCurrency,
}: PoliciesWorkspaceProps) {
  const router = useRouter();
  const [policies, setPolicies] = useState<SpendingPolicy[]>(initialPolicies);
  const [violations, setViolations] =
    useState<PolicyViolationWithReceipt[]>(initialViolations);

  const [name, setName] = useState("");
  const [ruleType, setRuleType] = useState<PolicyRuleType>(
    "category_max_transaction"
  );
  const [category, setCategory] = useState<string>("Food & Dining");
  const [thresholdAmount, setThresholdAmount] = useState("");
  const [currency, setCurrency] = useState(defaultCurrency);
  const [keywordsText, setKeywordsText] = useState("");

  const [creating, setCreating] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const needsCategory =
    ruleType === "category_max_transaction" ||
    ruleType === "category_monthly_limit";
  const isKeywordRule = ruleType === "prohibited_keyword";

  async function refreshAll() {
    const res = await fetch("/api/policies");
    if (res.ok) {
      const data = await res.json();
      setPolicies(data.policies ?? []);
      setViolations(data.violations ?? []);
    }
  }

  function applyPreset(preset: {
    name: string;
    ruleType: PolicyRuleType;
    category?: string;
    threshold?: string;
    currency?: string;
    keywords?: string;
  }) {
    setName(preset.name);
    setRuleType(preset.ruleType);
    if (preset.category) setCategory(preset.category);
    setThresholdAmount(preset.threshold ?? "");
    if (preset.currency) setCurrency(preset.currency);
    setKeywordsText(preset.keywords ?? "");
    setError(null);
  }

  async function handleCreatePolicy(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setCreating(true);

    const parsedLimit =
      !isKeywordRule && thresholdAmount.trim() !== ""
        ? Number(thresholdAmount)
        : null;
    if (!isKeywordRule && (parsedLimit === null || Number.isNaN(parsedLimit))) {
      setError("Enter a valid numeric threshold amount.");
      setCreating(false);
      return;
    }

    const keywords = isKeywordRule
      ? keywordsText
          .split(",")
          .map((k) => k.trim())
          .filter(Boolean)
      : [];

    try {
      const res = await fetch("/api/policies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          rule_type: ruleType,
          category: needsCategory ? category : null,
          threshold_amount: isKeywordRule ? null : parsedLimit,
          currency,
          prohibited_keywords: keywords,
          is_active: true,
        }),
      });
      const payload = await res.json();
      if (!res.ok) {
        setError(payload.error || "Could not create spending policy.");
        return;
      }

      setName("");
      setThresholdAmount("");
      setKeywordsText("");
      await refreshAll();
      setInfoMessage(
        `Policy "${payload.policy.name}" created and evaluated across ${
          payload.evaluation?.evaluatedReceipts ?? 0
        } receipt(s).`
      );
      router.refresh();
    } finally {
      setCreating(false);
    }
  }

  async function handleTogglePolicy(policy: SpendingPolicy) {
    setBusyId(policy.id);
    setError(null);
    try {
      const res = await fetch(`/api/policies/${policy.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_active: !policy.is_active }),
      });
      if (res.ok) {
        await refreshAll();
        router.refresh();
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeletePolicy(id: string) {
    if (!window.confirm("Delete this spending policy and its violation logs?")) {
      return;
    }
    setBusyId(id);
    try {
      const res = await fetch(`/api/policies/${id}`, { method: "DELETE" });
      if (res.ok) {
        await refreshAll();
        router.refresh();
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleReevaluateAll() {
    setEvaluating(true);
    setError(null);
    setInfoMessage(null);
    try {
      const res = await fetch("/api/policies/evaluate", { method: "POST" });
      const payload = await res.json();
      if (res.ok) {
        await refreshAll();
        setInfoMessage(
          `Evaluated ${payload.evaluatedReceipts} receipt(s); found ${payload.totalViolations} total violation(s).`
        );
        router.refresh();
      }
    } finally {
      setEvaluating(false);
    }
  }

  async function handleViolationStatus(
    violationId: string,
    status: "open" | "acknowledged" | "dismissed"
  ) {
    setBusyId(violationId);
    try {
      const res = await fetch(`/api/policies/violations/${violationId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (res.ok) {
        await refreshAll();
        router.refresh();
      }
    } finally {
      setBusyId(null);
    }
  }

  const openViolations = violations.filter((v) => v.status === "open");

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
              Spending Policies
            </h1>
            <Badge variant={openViolations.length > 0 ? "danger" : "mint"}>
              {openViolations.length} open alert(s)
            </Badge>
          </div>
          <p className="mt-1 text-sm text-zinc-500">
            Define deterministic rules for meal caps, weekly/monthly limits, and
            prohibited items.
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleReevaluateAll}
          disabled={evaluating}
        >
          {evaluating ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <RefreshCw className="h-4 w-4" />
          )}
          Re-evaluate all receipts
        </Button>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Policy error</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {infoMessage && (
        <Alert variant="success">
          <CheckCircle2 className="h-4 w-4" />
          <AlertTitle>Policies updated</AlertTitle>
          <AlertDescription>{infoMessage}</AlertDescription>
        </Alert>
      )}

      {/* Create Policy Card */}
      <Card>
        <CardHeader>
          <CardTitle>Create Spending Rule</CardTitle>
          <CardDescription>
            Quick presets or configure your own deterministic rule.
          </CardDescription>
          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="button"
              onClick={() =>
                applyPreset({
                  name: "Maximum meal expense",
                  ruleType: "category_max_transaction",
                  category: "Food & Dining",
                  threshold: "500",
                  currency: "INR",
                })
              }
              className="rounded-full border border-zinc-200 bg-[#fcfcfd] px-3 py-1 text-xs text-zinc-700 hover:border-blue-300 hover:bg-[#eff6ff] cursor-pointer"
            >
              Max meal: ₹500
            </button>
            <button
              type="button"
              onClick={() =>
                applyPreset({
                  name: "No alcohol purchases",
                  ruleType: "prohibited_keyword",
                  keywords: "alcohol, beer, wine, vodka, whiskey, liquor, bar",
                })
              }
              className="rounded-full border border-zinc-200 bg-[#fcfcfd] px-3 py-1 text-xs text-zinc-700 hover:border-blue-300 hover:bg-[#eff6ff] cursor-pointer"
            >
              No alcohol purchases
            </button>
            <button
              type="button"
              onClick={() =>
                applyPreset({
                  name: "Weekly spending limit",
                  ruleType: "weekly_limit",
                  threshold: "5000",
                  currency: "INR",
                })
              }
              className="rounded-full border border-zinc-200 bg-[#fcfcfd] px-3 py-1 text-xs text-zinc-700 hover:border-blue-300 hover:bg-[#eff6ff] cursor-pointer"
            >
              Weekly limit: ₹5,000
            </button>
            <button
              type="button"
              onClick={() =>
                applyPreset({
                  name: "Monthly shopping limit",
                  ruleType: "category_monthly_limit",
                  category: "Shopping",
                  threshold: "10000",
                  currency: "INR",
                })
              }
              className="rounded-full border border-zinc-200 bg-[#fcfcfd] px-3 py-1 text-xs text-zinc-700 hover:border-blue-300 hover:bg-[#eff6ff] cursor-pointer"
            >
              Monthly shopping: ₹10,000
            </button>
          </div>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={handleCreatePolicy}
            className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
          >
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="policyName">Policy Name</Label>
              <Input
                id="policyName"
                placeholder="e.g. Maximum meal expense"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label>Rule Type</Label>
              <Select
                value={ruleType}
                onValueChange={(v) => setRuleType(v as PolicyRuleType)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(RULE_TYPE_LABELS).map(([k, label]) => (
                    <SelectItem key={k} value={k}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {needsCategory && (
              <div className="space-y-1.5">
                <Label>Category</Label>
                <Select value={category} onValueChange={setCategory}>
                  <SelectTrigger>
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
            )}

            {isKeywordRule ? (
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="keywords">
                  Prohibited Keywords (comma-separated)
                </Label>
                <Input
                  id="keywords"
                  placeholder="alcohol, beer, wine, bar"
                  value={keywordsText}
                  onChange={(e) => setKeywordsText(e.target.value)}
                  required
                />
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="limit">Allowed Limit</Label>
                  <Input
                    id="limit"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="500"
                    value={thresholdAmount}
                    onChange={(e) => setThresholdAmount(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Currency</Label>
                  <Select value={currency} onValueChange={setCurrency}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SUPPORTED_CURRENCIES.map((c) => (
                        <SelectItem key={c.code} value={c.code}>
                          {c.code} ({c.symbol})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </>
            )}

            <div className="flex items-end sm:col-span-2 lg:col-span-4">
              <Button type="submit" size="sm" disabled={creating}>
                {creating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                Create &amp; evaluate rule
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Active Rules List */}
      <Card>
        <CardHeader>
          <CardTitle>Configured Rules ({policies.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {policies.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-200 bg-[#fcfcfd] py-8 text-center text-xs text-zinc-500">
              No spending policies configured yet. Use a preset above to create
              your first rule.
            </div>
          ) : (
            <div className="divide-y divide-zinc-100">
              {policies.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3.5 text-sm"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-zinc-900">
                        {p.name}
                      </span>
                      <Badge variant={p.is_active ? "mint" : "default"}>
                        {p.is_active ? "Active" : "Paused"}
                      </Badge>
                      <Badge variant="outline" className="text-[11px]">
                        {RULE_TYPE_LABELS[p.rule_type]}
                      </Badge>
                      {p.category && (
                        <Badge variant="blue" className="text-[11px]">
                          {p.category}
                        </Badge>
                      )}
                    </div>
                    <p className="mt-1 text-xs font-mono text-zinc-500">
                      {p.rule_type === "prohibited_keyword"
                        ? `Keywords: ${p.prohibited_keywords.join(", ")}`
                        : `Limit: ${formatCurrency(
                            p.threshold_amount,
                            p.currency
                          )}`}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busyId === p.id}
                      onClick={() => handleTogglePolicy(p)}
                    >
                      {p.is_active ? "Pause" : "Enable"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={busyId === p.id}
                      className="text-zinc-400 hover:text-red-600 hover:bg-red-50"
                      onClick={() => handleDeletePolicy(p.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Policy Violations Ledger */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-red-600" />
            <CardTitle>Policy Violations ({violations.length})</CardTitle>
          </div>
          <CardDescription>
            Deterministic audit trail of receipts violating active rules.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {violations.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-200 bg-[#fcfcfd] py-8 text-center text-xs text-zinc-500">
              No policy violations detected across your receipts.
            </div>
          ) : (
            <div className="space-y-3">
              {violations.map((v) => {
                const curr = v.currency ?? defaultCurrency;
                const isOpen = v.status === "open";
                return (
                  <div
                    key={v.id}
                    className={`flex flex-col lg:flex-row lg:items-center justify-between gap-4 rounded-xl border p-4 text-xs ${
                      isOpen
                        ? "border-red-200 bg-red-50/50"
                        : "border-zinc-200/80 bg-[#fcfcfd]"
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-zinc-900">
                          {v.policy_name}
                        </span>
                        <Badge variant={isOpen ? "danger" : "outline"}>
                          {v.status}
                        </Badge>
                        <Link
                          href={`/receipts/${v.receipt_id}`}
                          className="inline-flex items-center gap-1 font-medium text-[#1d4ed8] hover:underline"
                        >
                          {v.merchant_name ?? v.file_name}
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                      </div>
                      <p className="text-zinc-700">{v.violated_condition}</p>
                      <div className="flex flex-wrap gap-5 font-mono text-[11px] text-zinc-600">
                        {v.actual_amount !== null && (
                          <span>
                            Actual:{" "}
                            <strong className="text-zinc-900">
                              {formatCurrency(v.actual_amount, curr)}
                            </strong>
                          </span>
                        )}
                        {v.allowed_limit !== null && (
                          <span>
                            Allowed limit:{" "}
                            <strong className="text-zinc-900">
                              {formatCurrency(v.allowed_limit, curr)}
                            </strong>
                          </span>
                        )}
                        {v.exceeded_amount !== null && v.exceeded_amount > 0 && (
                          <span className="text-red-700">
                            Exceeded by:{" "}
                            <strong>
                              {formatCurrency(v.exceeded_amount, curr)}
                            </strong>
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {isOpen ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="bg-white"
                            disabled={busyId === v.id}
                            onClick={() =>
                              handleViolationStatus(v.id, "acknowledged")
                            }
                          >
                            Acknowledge
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={busyId === v.id}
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
                          disabled={busyId === v.id}
                          onClick={() => handleViolationStatus(v.id, "open")}
                        >
                          Reopen
                        </Button>
                      )}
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
