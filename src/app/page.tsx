import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  Globe2,
  Lock,
  MessageSquareText,
  Scale,
  ShieldAlert,
  Sparkles,
  Users,
} from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { isBackendConfigured } from "@/lib/env";

export const dynamic = "force-dynamic";

const FEATURES = [
  {
    icon: Sparkles,
    title: "Structured AI Extraction",
    description:
      "Extract merchant, date, taxes, currency, and line items into strict JSON with calibrated per-field confidence scores.",
    tint: "bg-[#eff6ff] text-[#1d4ed8] border-[#dbeafe]",
  },
  {
    icon: Globe2,
    title: "Historical FX Conversion",
    description:
      "Fetch real historical exchange rates by transaction date via Frankfurter, with transparent weekend and holiday fallbacks.",
    tint: "bg-[#ecfdf5] text-[#047857] border-[#d1fae5]",
  },
  {
    icon: ShieldAlert,
    title: "Deterministic Auditing",
    description:
      "Detect duplicate uploads by file hash, flag unreadable fields as null, and verify line-item arithmetic without silent edits.",
    tint: "bg-[#fff7ed] text-[#c2410c] border-[#ffedd5]",
  },
  {
    icon: Scale,
    title: "Spending Policy Engine",
    description:
      "Enforce per-meal caps, weekly/monthly limits, and prohibited item keywords using deterministic backend rules.",
    tint: "bg-[#f5f3ff] text-[#6d28d9] border-[#ede9fe]",
  },
  {
    icon: MessageSquareText,
    title: "Grounded AI Assistant",
    description:
      "Query your real database totals in natural language with direct links back to every supporting receipt.",
    tint: "bg-[#eff6ff] text-[#1d4ed8] border-[#dbeafe]",
  },
  {
    icon: Users,
    title: "Group Splits & Reports",
    description:
      "Split expenses equally or by custom shares, compute minimal settlements, and export audit-ready CSV or PDF reports.",
    tint: "bg-[#ecfdf5] text-[#047857] border-[#d1fae5]",
  },
];

export default async function LandingPage() {
  let isAuthenticated = false;
  if (isBackendConfigured()) {
    try {
      const user = await getCurrentUser();
      isAuthenticated = Boolean(user);
    } catch {
      isAuthenticated = false;
    }
  }

  return (
    <div className="min-h-screen bg-[#fcfcfd] text-zinc-900 flex flex-col">
      {/* Navigation */}
      <header className="sticky top-0 z-30 border-b border-zinc-200/70 bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Logo href="/" />
          <nav className="hidden md:flex items-center gap-8 text-sm text-zinc-600">
            <a href="#features" className="hover:text-zinc-900 transition-colors">
              Capabilities
            </a>
            <a href="#preview" className="hover:text-zinc-900 transition-colors">
              Extraction
            </a>
            <a href="#security" className="hover:text-zinc-900 transition-colors">
              Guardrails
            </a>
          </nav>
          <div className="flex items-center gap-2.5">
            {isAuthenticated ? (
              <Button asChild size="sm">
                <Link href="/dashboard">
                  Open dashboard
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </Button>
            ) : (
              <>
                <Button asChild variant="ghost" size="sm">
                  <Link href="/login">Sign in</Link>
                </Button>
                <Button asChild size="sm">
                  <Link href="/signup">
                    Get started
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero */}
        <section className="relative overflow-hidden soft-grid-bg border-b border-zinc-200/70">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 sm:py-28 lg:px-8">
            <div className="mx-auto max-w-3xl text-center">
              <Badge variant="blue" className="mb-6 px-3 py-1">
                <Sparkles className="h-3 w-3" />
                AI Receipt Intelligence &amp; Financial Control
              </Badge>
              <h1 className="text-4xl font-semibold tracking-tight text-zinc-900 sm:text-5xl lg:text-[54px] lg:leading-[1.08]">
                Turn messy receipts into{" "}
                <span className="text-zinc-500">audit-ready</span> financial clarity.
              </h1>
              <p className="mt-6 text-base sm:text-lg text-zinc-600 leading-relaxed max-w-2xl mx-auto">
                Upload PDFs, photos, and forwarded invoices. LedgerLens extracts structured
                line items with Gemini, converts historical currencies via real FX APIs, enforces
                spending rules, and keeps every calculation grounded in PostgreSQL.
              </p>

              <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
                <Button asChild size="lg">
                  <Link href={isAuthenticated ? "/dashboard" : "/signup"}>
                    {isAuthenticated ? "Go to dashboard" : "Create free workspace"}
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
                <Button asChild variant="outline" size="lg">
                  <Link href="/login">Sign in to existing account</Link>
                </Button>
              </div>

              <div className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-zinc-500">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  Row Level Security isolated
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  Zero fabricated numbers
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  Historical FX transparency
                </span>
              </div>
            </div>

            {/* Structured Extraction Preview */}
            <div id="preview" className="mx-auto mt-16 max-w-4xl">
              <Card className="overflow-hidden border-zinc-200/90 bg-white/95">
                <div className="flex items-center justify-between border-b border-zinc-100 bg-zinc-50/70 px-5 py-3">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-zinc-300" />
                    <span className="h-2.5 w-2.5 rounded-full bg-zinc-300" />
                    <span className="h-2.5 w-2.5 rounded-full bg-zinc-300" />
                    <span className="ml-2 text-xs font-medium text-zinc-500">
                      Sample Receipt Pipeline Preview
                    </span>
                  </div>
                  <Badge variant="mint">Verified Arithmetic</Badge>
                </div>

                <CardContent className="grid gap-6 p-6 md:grid-cols-2">
                  <div className="space-y-4 rounded-xl border border-zinc-200/70 bg-[#fcfcfd] p-5">
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                          Extracted Merchant
                        </p>
                        <p className="mt-1 text-lg font-semibold text-zinc-900">
                          Blue Bottle Tokyo
                        </p>
                        <p className="text-xs text-zinc-500 font-mono mt-0.5">
                          2026-12-10 · Food &amp; Dining
                        </p>
                      </div>
                      <Badge variant="lavender">Confidence 0.97</Badge>
                    </div>

                    <div className="grid grid-cols-2 gap-3 pt-2 border-t border-zinc-100">
                      <div>
                        <p className="text-[11px] text-zinc-500">Original Total</p>
                        <p className="text-base font-semibold font-mono tabular-nums text-zinc-900">
                          ¥2,420.00
                        </p>
                        <p className="text-[11px] text-zinc-400 font-mono">
                          Tax: ¥220.00 (10%)
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-zinc-500">
                          Converted (USD)
                        </p>
                        <p className="text-base font-semibold font-mono tabular-nums text-[#047857]">
                          $15.94
                        </p>
                        <p className="text-[11px] text-zinc-400 font-mono">
                          Rate: 0.006587 · Frankfurter
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-zinc-200/70 bg-zinc-50/70 p-4 font-mono text-xs text-zinc-700 overflow-x-auto">
                    <div className="mb-2 flex items-center justify-between text-[11px] text-zinc-400">
                      <span>structured_output.json</span>
                      <span>No guessed fields</span>
                    </div>
                    <pre className="leading-relaxed">{`{
  "merchant": "Blue Bottle Tokyo",
  "date": "2026-12-10",
  "total": 2420,
  "currency": "JPY",
  "tax": 220,
  "category": "Food & Dining",
  "confidence": {
    "merchant": 0.98,
    "date": 0.96,
    "total": 0.99,
    "currency": 1.00
  }
}`}</pre>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </section>

        {/* Capabilities */}
        <section id="features" className="mx-auto max-w-6xl px-4 py-20 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <Badge variant="lavender" className="mb-3">
              End-to-end financial stack
            </Badge>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-900">
              Built for accuracy, auditability, and multi-currency teams.
            </h2>
            <p className="mt-3 text-sm sm:text-base text-zinc-600 leading-relaxed">
              Every module separates AI extraction from deterministic backend math so your
              numbers remain trustworthy.
            </p>
          </div>

          <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <Card
                  key={feature.title}
                  className="transition-all duration-200 hover:-translate-y-0.5 hover:border-zinc-300/90"
                >
                  <CardContent className="p-6">
                    <div
                      className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border ${feature.tint}`}
                    >
                      <Icon className="h-5 w-5" />
                    </div>
                    <h3 className="mt-4 text-base font-semibold text-zinc-900">
                      {feature.title}
                    </h3>
                    <p className="mt-2 text-sm text-zinc-500 leading-relaxed">
                      {feature.description}
                    </p>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </section>

        {/* Guardrails */}
        <section
          id="security"
          className="border-t border-zinc-200/70 bg-white py-16"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="grid gap-8 rounded-2xl border border-zinc-200/80 bg-[#fcfcfd] p-8 md:grid-cols-3">
              <div>
                <div className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#eff6ff] border border-[#dbeafe] text-[#1d4ed8]">
                  <Lock className="h-4 w-4" />
                </div>
                <h3 className="mt-3 text-sm font-semibold text-zinc-900">
                  Strict Data Isolation
                </h3>
                <p className="mt-1.5 text-xs text-zinc-500 leading-relaxed">
                  Every table and storage bucket enforces PostgreSQL Row Level Security scoped
                  to your authenticated user ID.
                </p>
              </div>
              <div>
                <div className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#ecfdf5] border border-[#d1fae5] text-[#047857]">
                  <CheckCircle2 className="h-4 w-4" />
                </div>
                <h3 className="mt-3 text-sm font-semibold text-zinc-900">
                  Null Over Hallucination
                </h3>
                <p className="mt-1.5 text-xs text-zinc-500 leading-relaxed">
                  Unreadable receipt fields stay null and are flagged for review—never guessed or
                  silently overwritten.
                </p>
              </div>
              <div>
                <div className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#f5f3ff] border border-[#ede9fe] text-[#6d28d9]">
                  <FileSpreadsheet className="h-4 w-4" />
                </div>
                <h3 className="mt-3 text-sm font-semibold text-zinc-900">
                  Audit-Ready Exports
                </h3>
                <p className="mt-1.5 text-xs text-zinc-500 leading-relaxed">
                  Preserve original amounts alongside historical FX rates, dates, and policy
                  warnings in CSV and PDF reports.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-zinc-200/70 bg-white py-8">
        <div className="mx-auto flex max-w-6xl flex-col sm:flex-row items-center justify-between gap-4 px-4 sm:px-6 lg:px-8 text-xs text-zinc-500">
          <Logo href="/" />
          <p>
            LedgerLens · Powered by Next.js, Neon PostgreSQL, Gemini Structured JSON &amp;
            Frankfurter FX.
          </p>
        </div>
      </footer>
    </div>
  );
}
