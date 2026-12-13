"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  BarChart3,
  ExternalLink,
  FilterX,
  Globe2,
  Loader2,
  ReceiptText,
  TrendingUp,
} from "lucide-react";
import type { AnalyticsPayload } from "@/lib/analytics/queries";
import { EXPENSE_CATEGORIES, formatCurrency } from "@/lib/utils";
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

const PASTEL_COLORS = [
  "#60A5FA", // soft blue
  "#A78BFA", // soft lavender
  "#34D399", // soft mint
  "#FDBA74", // soft peach
  "#93C5FD",
  "#C4B5FD",
  "#6EE7B7",
  "#CBD5E1",
];

interface AnalyticsDashboardProps {
  initialData: AnalyticsPayload;
}

const emptySubscribe = () => () => {};

export function AnalyticsDashboard({ initialData }: AnalyticsDashboardProps) {
  const [data, setData] = useState<AnalyticsPayload>(initialData);
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [category, setCategory] = useState("all");
  const [merchant, setMerchant] = useState("all");
  const [currency, setCurrency] = useState("all");

  const refreshAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (fromDate) params.set("from", fromDate);
      if (toDate) params.set("to", toDate);
      if (category !== "all") params.set("category", category);
      if (merchant !== "all") params.set("merchant", merchant);
      if (currency !== "all") params.set("currency", currency);

      const res = await fetch(`/api/analytics?${params.toString()}`);
      if (res.ok) {
        const json = (await res.json()) as AnalyticsPayload;
        setData(json);
      } else {
        const err = await res.json().catch(() => ({}));
        setError(err.error || "Could not refresh analytics.");
      }
    } catch {
      setError("Network error while refreshing analytics.");
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate, category, merchant, currency]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void refreshAnalytics();
    }, 180);
    return () => clearTimeout(timer);
  }, [refreshAnalytics]);

  function handleResetFilters() {
    setFromDate("");
    setToDate("");
    setCategory("all");
    setMerchant("all");
    setCurrency("all");
  }

  const { summary } = data;
  const hasActiveFilters =
    Boolean(fromDate) ||
    Boolean(toDate) ||
    category !== "all" ||
    merchant !== "all" ||
    currency !== "all";

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
              Expense Analytics
            </h1>
            <Badge variant="mint">{summary.reportingCurrency}</Badge>
            {loading && (
              <Loader2 className="h-4 w-4 animate-spin text-zinc-400" />
            )}
          </div>
          <p className="mt-1 text-sm text-zinc-500">
            Real-time aggregations computed directly from your PostgreSQL
            receipt ledger.
          </p>
        </div>

        {hasActiveFilters && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleResetFilters}
          >
            <FilterX className="h-4 w-4" />
            Reset filters
          </Button>
        )}
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="p-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-1">
            <Label htmlFor="fromDate">From Date</Label>
            <Input
              id="fromDate"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="h-9 text-xs"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="toDate">To Date</Label>
            <Input
              id="toDate"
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

          <div className="space-y-1">
            <Label>Merchant</Label>
            <Select value={merchant} onValueChange={setMerchant}>
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All merchants</SelectItem>
                {data.filterOptions.merchants.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label>Original Currency</Label>
            <Select value={currency} onValueChange={setCurrency}>
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All currencies</SelectItem>
                {data.filterOptions.currencies.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Could not load filtered analytics</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {summary.unconvertedCount > 0 && (
        <Alert variant="warning">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Unconverted receipts excluded from totals</AlertTitle>
          <AlertDescription>
            {summary.unconvertedCount} receipt(s) do not yet have a converted
            amount in {summary.reportingCurrency}. Visit{" "}
            <Link href="/receipts" className="underline font-medium">
              Receipts
            </Link>{" "}
            and click <strong>Refresh FX</strong>.
          </AlertDescription>
        </Alert>
      )}

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-medium">
              Total Expenditure
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold font-mono tabular-nums text-zinc-900">
              {formatCurrency(
                summary.totalExpenditure,
                summary.reportingCurrency
              )}
            </p>
            {summary.monthlyBudget !== null && (
              <p className="mt-1 text-xs text-zinc-500">
                Monthly budget:{" "}
                {formatCurrency(
                  summary.monthlyBudget,
                  summary.reportingCurrency
                )}
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-medium">
              Receipts Analyzed
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold font-mono tabular-nums text-zinc-900">
              {summary.receiptCount}
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              Filtered verified records
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-medium">
              Average Transaction
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold font-mono tabular-nums text-zinc-900">
              {formatCurrency(
                summary.averageTransaction,
                summary.reportingCurrency
              )}
            </p>
            <p className="mt-1 text-xs text-zinc-500">Per receipt mean</p>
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
              {formatCurrency(summary.totalTax, summary.reportingCurrency)}
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              Sum of reported receipt taxes
            </p>
          </CardContent>
        </Card>
      </div>

      {summary.receiptCount === 0 ? (
        <Card>
          <CardContent className="py-14 text-center">
            <BarChart3 className="mx-auto h-9 w-9 text-zinc-300" />
            <p className="mt-3 text-sm font-medium text-zinc-800">
              No analytics data for the selected filters
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              Upload receipts or clear filters to visualize category, weekly,
              monthly, and currency spending trends.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Charts Row 1: Category Breakdown + Monthly Trend */}
          <div className="grid gap-6 lg:grid-cols-12">
            <Card className="lg:col-span-5">
              <CardHeader>
                <CardTitle>Spending by Category</CardTitle>
                <CardDescription>
                  Share of total spend in {summary.reportingCurrency}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="h-[240px] w-full min-w-0">
                  {mounted && (
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={data.byCategory}
                          dataKey="amount"
                          nameKey="category"
                          cx="50%"
                          cy="50%"
                          innerRadius={56}
                          outerRadius={88}
                          paddingAngle={2}
                        >
                          {data.byCategory.map((entry, idx) => (
                            <Cell
                              key={entry.category}
                              fill={PASTEL_COLORS[idx % PASTEL_COLORS.length]}
                            />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(value) =>
                            formatCurrency(
                              Number(value),
                              summary.reportingCurrency
                            )
                          }
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  )}
                </div>

                <div className="space-y-2">
                  {data.byCategory.map((cat, idx) => (
                    <div
                      key={cat.category}
                      className="flex items-center justify-between text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{
                            backgroundColor:
                              PASTEL_COLORS[idx % PASTEL_COLORS.length],
                          }}
                        />
                        <span className="text-zinc-700">{cat.category}</span>
                      </div>
                      <div className="font-mono tabular-nums text-zinc-900">
                        {formatCurrency(cat.amount, summary.reportingCurrency)}{" "}
                        <span className="text-zinc-400">({cat.sharePct}%)</span>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card className="lg:col-span-7">
              <CardHeader>
                <div className="flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-[#2563eb]" />
                  <CardTitle>Monthly Spending Trends</CardTitle>
                </div>
                <CardDescription>
                  Chronological monthly expenditure ({summary.reportingCurrency})
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="h-[320px] w-full min-w-0">
                  {mounted && (
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={data.byMonth}>
                        <defs>
                          <linearGradient
                            id="pastelBlueFill"
                            x1="0"
                            y1="0"
                            x2="0"
                            y2="1"
                          >
                            <stop
                              offset="5%"
                              stopColor="#60A5FA"
                              stopOpacity={0.35}
                            />
                            <stop
                              offset="95%"
                              stopColor="#60A5FA"
                              stopOpacity={0.02}
                            />
                          </linearGradient>
                        </defs>
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="#F1F5F9"
                          vertical={false}
                        />
                        <XAxis
                          dataKey="label"
                          tick={{ fontSize: 11, fill: "#6B7280" }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          tick={{ fontSize: 11, fill: "#6B7280" }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          formatter={(value) =>
                            formatCurrency(
                              Number(value),
                              summary.reportingCurrency
                            )
                          }
                        />
                        <Area
                          type="monotone"
                          dataKey="amount"
                          stroke="#3B82F6"
                          strokeWidth={2}
                          fill="url(#pastelBlueFill)"
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Charts Row 2: Weekly Spending + Currency Distribution */}
          <div className="grid gap-6 lg:grid-cols-12">
            <Card className="lg:col-span-7">
              <CardHeader>
                <CardTitle>Spending by Week</CardTitle>
                <CardDescription>
                  Weekly buckets grouped by Monday start date
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="h-[280px] w-full min-w-0">
                  {mounted && (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.byWeek}>
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="#F1F5F9"
                          vertical={false}
                        />
                        <XAxis
                          dataKey="label"
                          tick={{ fontSize: 11, fill: "#6B7280" }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          tick={{ fontSize: 11, fill: "#6B7280" }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          formatter={(value) =>
                            formatCurrency(
                              Number(value),
                              summary.reportingCurrency
                            )
                          }
                        />
                        <Bar
                          dataKey="amount"
                          fill="#A78BFA"
                          radius={[8, 8, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card className="lg:col-span-5">
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Globe2 className="h-4 w-4 text-[#047857]" />
                  <CardTitle>Currency Distribution</CardTitle>
                </div>
                <CardDescription>
                  Original transaction currencies vs converted totals
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {data.currencyDistribution.map((curr, idx) => (
                  <div
                    key={curr.currency}
                    className="rounded-xl border border-zinc-200/70 bg-[#fcfcfd] p-3 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-zinc-900">
                        {curr.currency}{" "}
                        <span className="font-sans font-normal text-zinc-400">
                          · {curr.count} receipt(s)
                        </span>
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-zinc-900">
                        {formatCurrency(
                          curr.convertedTotal,
                          summary.reportingCurrency
                        )}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-zinc-100 overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.min(100, curr.sharePct)}%`,
                          backgroundColor:
                            PASTEL_COLORS[idx % PASTEL_COLORS.length],
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-zinc-500 font-mono">
                      <span>
                        Orig: {formatCurrency(curr.originalTotal, curr.currency)}
                      </span>
                      <span>{curr.sharePct}% of total</span>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          {/* Largest Transactions */}
          <Card>
            <CardHeader>
              <CardTitle>Largest Transactions</CardTitle>
              <CardDescription>
                Top expenses sorted by converted amount ({summary.reportingCurrency})
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="divide-y divide-zinc-100">
                {data.largestTransactions.map((tx) => (
                  <div
                    key={tx.id}
                    className="flex items-center justify-between gap-4 py-3 text-sm"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#eff6ff] border border-[#dbeafe] text-[#1d4ed8] shrink-0">
                        <ReceiptText className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <Link
                          href={`/receipts/${tx.id}`}
                          className="truncate font-medium text-zinc-900 hover:underline underline-offset-4 block"
                        >
                          {tx.merchant_name ?? tx.file_name}
                        </Link>
                        <p className="text-xs text-zinc-500 font-mono">
                          {tx.transaction_date ?? "No date"} ·{" "}
                          {tx.category ?? "Uncategorized"}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-4 shrink-0">
                      <div className="text-right font-mono tabular-nums">
                        <p className="font-semibold text-zinc-900">
                          {formatCurrency(
                            tx.reporting_amount,
                            tx.reporting_currency
                          )}
                        </p>
                        {tx.original_currency &&
                          tx.original_currency !== tx.reporting_currency &&
                          tx.total_amount !== null && (
                            <p className="text-[11px] text-zinc-400">
                              Orig:{" "}
                              {formatCurrency(
                                tx.total_amount,
                                tx.original_currency
                              )}
                            </p>
                          )}
                      </div>
                      <Button asChild variant="ghost" size="icon">
                        <Link href={`/receipts/${tx.id}`} title="Open receipt">
                          <ExternalLink className="h-4 w-4" />
                        </Link>
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
