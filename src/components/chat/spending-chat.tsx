"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import {
  ExternalLink,
  FileText,
  Loader2,
  MessageSquareText,
  Send,
  Sparkles,
} from "lucide-react";
import type { SpendingAssistantAnswer } from "@/lib/chat/spending-assistant";
import { formatCurrency } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  payload?: SpendingAssistantAnswer;
  error?: string;
}

const EXAMPLE_QUESTIONS = [
  "How much did I spend on food in December?",
  "What was my total travel expenditure this month?",
  "Which merchant received the most money?",
  "Compare my spending between November and December.",
  "How much did I spend in foreign currencies?",
  "Show my five largest transactions.",
];

export function SpendingChat({
  reportingCurrency,
}: {
  reportingCurrency: string;
}) {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const seqRef = useRef(0);

  async function askQuestion(questionText: string) {
    const q = questionText.trim();
    if (!q || loading) return;

    const userId = `u-${++seqRef.current}`;
    const assistantId = `a-${++seqRef.current}`;
    const userTurn: ChatTurn = {
      id: userId,
      role: "user",
      text: q,
    };

    setTurns((prev) => [...prev, userTurn]);
    setInput("");
    setLoading(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q }),
      });

      const data = await res.json();
      if (!res.ok) {
        setTurns((prev) => [
          ...prev,
          {
            id: assistantId,
            role: "assistant",
            text: data.error || "Unable to answer that question right now.",
            error: data.error,
          },
        ]);
        return;
      }

      const payload = data as SpendingAssistantAnswer;
      setTurns((prev) => [
        ...prev,
        {
          id: assistantId,
          role: "assistant",
          text: payload.answer,
          payload,
        },
      ]);
    } catch {
      setTurns((prev) => [
        ...prev,
        {
          id: assistantId,
          role: "assistant",
          text: "Network error while querying your expense records.",
          error: "network",
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
              Spending Intelligence Assistant
            </h1>
            <Badge variant="lavender">SQL-Grounded</Badge>
          </div>
          <p className="mt-1 text-sm text-zinc-500">
            Every total is computed directly from your Neon PostgreSQL records
            in {reportingCurrency} with clickable receipt citations.
          </p>
        </div>
      </div>

      {/* Prompt suggestions */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Try asking</CardTitle>
          <CardDescription className="text-xs">
            Click a prompt or type your own question below.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {EXAMPLE_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={loading}
              onClick={() => void askQuestion(q)}
              className="rounded-full border border-zinc-200 bg-[#fcfcfd] px-3 py-1.5 text-xs text-zinc-700 hover:border-blue-300 hover:bg-[#eff6ff] hover:text-[#1d4ed8] transition-colors cursor-pointer disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </CardContent>
      </Card>

      {/* Conversation feed */}
      <Card className="min-h-[380px] flex flex-col justify-between">
        <CardContent className="p-6 space-y-5 flex-1">
          {turns.length === 0 ? (
            <div className="py-12 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl border border-[#ede9fe] bg-[#f5f3ff] text-[#6d28d9]">
                <MessageSquareText className="h-5 w-5" />
              </div>
              <p className="mt-4 text-sm font-medium text-zinc-900">
                Ask about your spending, categories, merchants, or currencies
              </p>
              <p className="mt-1 text-xs text-zinc-500 max-w-md mx-auto">
                The AI never invents or estimates totals—all calculations run on
                your isolated PostgreSQL ledger and include links to original
                receipts.
              </p>
            </div>
          ) : (
            turns.map((turn) => (
              <div
                key={turn.id}
                className={`flex ${
                  turn.role === "user" ? "justify-end" : "justify-start"
                }`}
              >
                {turn.role === "user" ? (
                  <div className="max-w-xl rounded-2xl bg-zinc-900 px-4 py-2.5 text-sm text-white">
                    {turn.text}
                  </div>
                ) : (
                  <div className="w-full max-w-3xl space-y-3 rounded-2xl border border-zinc-200/90 bg-[#fcfcfd] p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6d28d9]">
                        <Sparkles className="h-3.5 w-3.5" />
                        Verified Ledger Answer
                      </span>
                      {turn.payload && (
                        <Badge variant="outline" className="text-[10px]">
                          {turn.payload.plannerMode === "gemini"
                            ? "Gemini + SQL"
                            : "Deterministic SQL"}
                        </Badge>
                      )}
                    </div>

                    <p className="text-sm text-zinc-800 leading-relaxed">
                      {turn.text}
                    </p>

                    {turn.payload && turn.payload.metrics.length > 0 && (
                      <div className="grid gap-2.5 sm:grid-cols-3 pt-1">
                        {turn.payload.metrics.map((m) => (
                          <div
                            key={m.label}
                            className="rounded-xl border border-zinc-200/70 bg-white p-3"
                          >
                            <p className="text-[11px] text-zinc-500">
                              {m.label}
                            </p>
                            <p className="mt-0.5 text-base font-semibold font-mono tabular-nums text-zinc-900">
                              {m.value}
                            </p>
                            {m.sublabel && (
                              <p className="text-[11px] text-zinc-400">
                                {m.sublabel}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {turn.payload &&
                      turn.payload.supportingReceipts.length > 0 && (
                        <div className="pt-2 border-t border-zinc-200/70 space-y-2">
                          <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                            Supporting Receipts (
                            {turn.payload.supportingReceipts.length})
                          </p>
                          <div className="grid gap-2 sm:grid-cols-2">
                            {turn.payload.supportingReceipts.map((r) => (
                              <div
                                key={r.id}
                                className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200/80 bg-white px-3 py-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <Link
                                    href={`/receipts/${r.id}`}
                                    className="truncate font-medium text-zinc-900 hover:underline underline-offset-4 block"
                                  >
                                    {r.merchant_name ?? r.file_name}
                                  </Link>
                                  <p className="text-[11px] font-mono text-zinc-500">
                                    {r.transaction_date ?? "No date"} ·{" "}
                                    {r.reporting_amount !== null
                                      ? formatCurrency(
                                          r.reporting_amount,
                                          r.reporting_currency
                                        )
                                      : r.total_amount !== null
                                        ? formatCurrency(
                                            r.total_amount,
                                            r.original_currency ?? "USD"
                                          )
                                        : "—"}
                                  </p>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <Button
                                    asChild
                                    variant="ghost"
                                    size="icon"
                                    title="Open original document"
                                    className="h-7 w-7"
                                  >
                                    <a
                                      href={`/api/receipts/${r.id}/file`}
                                      target="_blank"
                                      rel="noreferrer"
                                    >
                                      <FileText className="h-3.5 w-3.5" />
                                    </a>
                                  </Button>
                                  <Button
                                    asChild
                                    variant="ghost"
                                    size="icon"
                                    title="View receipt details"
                                    className="h-7 w-7"
                                  >
                                    <Link href={`/receipts/${r.id}`}>
                                      <ExternalLink className="h-3.5 w-3.5" />
                                    </Link>
                                  </Button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                  </div>
                )}
              </div>
            ))
          )}

          {loading && (
            <div className="flex items-center gap-2 text-xs text-zinc-500">
              <Loader2 className="h-4 w-4 animate-spin text-[#6d28d9]" />
              Querying your PostgreSQL ledger...
            </div>
          )}
        </CardContent>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void askQuestion(input);
          }}
          className="flex items-center gap-2 border-t border-zinc-200/80 p-4 bg-white rounded-b-2xl"
        >
          <Input
            placeholder="Ask a question about your receipts and expenses..."
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={loading}
          />
          <Button type="submit" disabled={loading || !input.trim()}>
            <Send className="h-4 w-4" />
            Ask
          </Button>
        </form>
      </Card>
    </div>
  );
}
