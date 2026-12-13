import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CreditCard,
  ReceiptText,
  Scale,
  Settings,
  ShieldCheck,
  Users,
} from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { withUserDb } from "@/lib/db";
import { formatCurrency } from "@/lib/utils";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  const preferredCurrency = user.profile.preferred_currency || "USD";
  const monthlyBudget = user.profile.monthly_budget;
  const fullName =
    user.profile.full_name || user.email.split("@")[0] || "there";

  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = now.getMonth() + 1;
  const lastDay = new Date(yyyy, mm, 0).getDate();
  const monthStartIso = `${yyyy}-${String(mm).padStart(2, "0")}-01`;
  const monthEndIso = `${yyyy}-${String(mm).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;

  const stats = await withUserDb(user.id, async (client) => {
    const receiptsCount = await client.query<{ count: string }>(
      `select count(*)::text as count from public.receipts where user_id = $1`,
      [user.id]
    );
    const violationsCount = await client.query<{ count: string }>(
      `select count(*)::text as count from public.policy_violations where user_id = $1 and status = 'open'`,
      [user.id]
    );
    const groupsCount = await client.query<{ count: string }>(
      `select count(*)::text as count from public.expense_groups where owner_id = $1`,
      [user.id]
    );
    const recentReceipts = await client.query<{
      id: string;
      merchant_name: string | null;
      transaction_date: string | null;
      converted_amount: string | null;
      total_amount: string | null;
      original_currency: string | null;
      status: string;
    }>(
      `select id, merchant_name, transaction_date::text, converted_amount::text, total_amount::text, original_currency, status
       from public.receipts
       where user_id = $1
       order by created_at desc
       limit 5`,
      [user.id]
    );
    const monthRows = await client.query<{
      converted_amount: string | null;
      reporting_currency: string | null;
      total_amount: string | null;
      original_currency: string | null;
    }>(
      `select converted_amount::text, reporting_currency, total_amount::text, original_currency
       from public.receipts
       where user_id = $1
         and is_duplicate_of is null
         and coalesce(transaction_date, created_at::date) between $2::date and $3::date`,
      [user.id, monthStartIso, monthEndIso]
    );
    const openViolationRows = await client.query<{
      id: string;
      receipt_id: string;
      policy_name: string;
      violated_condition: string;
      actual_amount: string | null;
      allowed_limit: string | null;
      exceeded_amount: string | null;
      currency: string | null;
      merchant_name: string | null;
      file_name: string;
    }>(
      `select v.id, v.receipt_id, v.policy_name, v.violated_condition,
              v.actual_amount::text, v.allowed_limit::text, v.exceeded_amount::text,
              v.currency, r.merchant_name, r.file_name
       from public.policy_violations v
       join public.receipts r on r.id = v.receipt_id
       where v.user_id = $1 and v.status = 'open'
       order by v.created_at desc
       limit 5`,
      [user.id]
    );

    const currentMonthSpend = monthRows.rows.reduce((acc, row) => {
      if (
        row.converted_amount !== null &&
        row.reporting_currency?.toUpperCase() === preferredCurrency.toUpperCase()
      ) {
        return acc + Number(row.converted_amount);
      }
      if (
        row.original_currency?.toUpperCase() === preferredCurrency.toUpperCase() &&
        row.total_amount !== null
      ) {
        return acc + Number(row.total_amount);
      }
      return acc;
    }, 0);

    return {
      receiptCount: Number(receiptsCount.rows[0]?.count ?? 0),
      openViolations: Number(violationsCount.rows[0]?.count ?? 0),
      activeGroups: Number(groupsCount.rows[0]?.count ?? 0),
      recentReceipts: recentReceipts.rows,
      currentMonthSpend,
      openViolationRows: openViolationRows.rows,
    };
  });

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
              Welcome back, {fullName}
            </h1>
            <Badge variant="mint">{preferredCurrency}</Badge>
          </div>
          <p className="mt-1 text-sm text-zinc-500">
            Your private financial workspace is backed by Neon PostgreSQL with
            Row Level Security.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Button asChild variant="outline" size="sm">
            <Link href="/settings">
              <Settings className="h-4 w-4" />
              Preferences
            </Link>
          </Button>
          <Button asChild size="sm">
            <Link href="/receipts">
              Upload receipts
              <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardDescription className="text-xs font-medium">
                This Month ({preferredCurrency})
              </CardDescription>
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#eff6ff] border border-[#dbeafe] text-[#1d4ed8]">
                <CreditCard className="h-4 w-4" />
              </span>
            </div>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold font-mono tabular-nums text-zinc-900">
              {formatCurrency(stats.currentMonthSpend, preferredCurrency)}
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              {monthlyBudget !== null
                ? `Budget: ${formatCurrency(monthlyBudget, preferredCurrency)}`
                : "No monthly budget set"}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardDescription className="text-xs font-medium">
                Receipts Stored
              </CardDescription>
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#ecfdf5] border border-[#d1fae5] text-[#047857]">
                <ReceiptText className="h-4 w-4" />
              </span>
            </div>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold font-mono tabular-nums text-zinc-900">
              {stats.receiptCount}
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              Stored in private file storage
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardDescription className="text-xs font-medium">
                Policy Warnings
              </CardDescription>
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#fff7ed] border border-[#ffedd5] text-[#c2410c]">
                <Scale className="h-4 w-4" />
              </span>
            </div>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold font-mono tabular-nums text-zinc-900">
              {stats.openViolations}
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              <Link href="/policies" className="hover:underline">
                Open items to review
              </Link>
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardDescription className="text-xs font-medium">
                Split Groups
              </CardDescription>
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#f5f3ff] border border-[#ede9fe] text-[#6d28d9]">
                <Users className="h-4 w-4" />
              </span>
            </div>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold font-mono tabular-nums text-zinc-900">
              {stats.activeGroups}
            </p>
            <p className="mt-1 text-xs text-zinc-500">Shared expense groups</p>
          </CardContent>
        </Card>
      </div>

      {/* Open Policy Warnings on Dashboard */}
      {stats.openViolationRows.length > 0 && (
        <Card className="border-red-200/80">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-red-600" />
              <div>
                <CardTitle>Open Spending Policy Alerts</CardTitle>
                <CardDescription>
                  Receipts that exceeded your active spending rules.
                </CardDescription>
              </div>
            </div>
            <Button asChild variant="outline" size="sm">
              <Link href="/policies">Review all</Link>
            </Button>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {stats.openViolationRows.map((v) => {
              const curr = v.currency ?? preferredCurrency;
              return (
                <div
                  key={v.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-red-200/70 bg-red-50/50 px-3.5 py-2.5 text-xs"
                >
                  <div className="space-y-0.5">
                    <p className="font-semibold text-red-950">
                      {v.policy_name} ·{" "}
                      <span className="font-normal text-red-800">
                        {v.merchant_name ?? v.file_name}
                      </span>
                    </p>
                    <p className="text-red-900">{v.violated_condition}</p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 font-mono">
                    {v.exceeded_amount !== null &&
                      Number(v.exceeded_amount) > 0 && (
                        <Badge variant="danger">
                          +
                          {formatCurrency(
                            Number(v.exceeded_amount),
                            curr
                          )}{" "}
                          over
                        </Badge>
                      )}
                    <Button asChild variant="outline" size="sm" className="bg-white">
                      <Link href={`/receipts/${v.receipt_id}`}>Inspect</Link>
                    </Button>
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* Main Two-Column Grid */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Recent Receipts</CardTitle>
              <CardDescription>
                Verified records directly from your Neon PostgreSQL ledger.
              </CardDescription>
            </div>
            <Button asChild variant="outline" size="sm">
              <Link href="/receipts">View all</Link>
            </Button>
          </CardHeader>
          <CardContent>
            {stats.recentReceipts.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-200 bg-[#fcfcfd] p-8 text-center">
                <ReceiptText className="mx-auto h-8 w-8 text-zinc-300" />
                <p className="mt-3 text-sm font-medium text-zinc-800">
                  No receipts uploaded yet
                </p>
                <p className="mt-1 text-xs text-zinc-500 max-w-sm mx-auto">
                  Upload receipt images or PDFs to run OCR, Gemini structured
                  extraction, historical FX conversion, and policy checks.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-zinc-100">
                {stats.recentReceipts.map((r) => {
                  const converted =
                    r.converted_amount !== null
                      ? Number(r.converted_amount)
                      : null;
                  const original =
                    r.total_amount !== null ? Number(r.total_amount) : null;
                  return (
                    <Link
                      key={r.id}
                      href={`/receipts/${r.id}`}
                      className="flex items-center justify-between py-3 text-sm hover:bg-zinc-50/70 rounded-lg px-2 -mx-2 transition-colors"
                    >
                      <div>
                        <p className="font-medium text-zinc-900">
                          {r.merchant_name ?? "Unidentified merchant"}
                        </p>
                        <p className="text-xs text-zinc-500 font-mono">
                          {r.transaction_date ?? "No date"} · {r.status}
                        </p>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <p className="font-medium text-zinc-900">
                          {formatCurrency(
                            converted ?? original,
                            converted !== null
                              ? preferredCurrency
                              : r.original_currency ?? preferredCurrency
                          )}
                        </p>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              <CardTitle>Active Capabilities</CardTitle>
            </div>
            <CardDescription>
              Verified pipeline active on your workspace.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {[
              "Multi-file receipt upload & OCR + Gemini JSON",
              "Duplicate detection & arithmetic validation",
              `Historical Frankfurter FX (${preferredCurrency})`,
              "Recharts analytics & SQL-grounded AI chat",
              "Deterministic spending policy rules",
            ].map((item) => (
              <div
                key={item}
                className="flex items-start gap-2.5 rounded-xl border border-zinc-100 bg-[#fcfcfd] px-3 py-2.5 text-zinc-700"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
                <span>{item}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
