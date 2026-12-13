import { GoogleGenAI, Type } from "@google/genai";
import { z } from "zod";
import { withUserDb } from "@/lib/db";
import {
  getGeminiModel,
  isGeminiConfigured,
} from "@/lib/receipts/gemini-extract";
import {
  EXPENSE_CATEGORIES,
  formatCurrency,
  toIsoDateString,
} from "@/lib/utils";

export type SpendingIntent =
  | "total_spend"
  | "category_spend"
  | "merchant_ranking"
  | "period_comparison"
  | "foreign_currency_spend"
  | "largest_transactions";

export interface SpendingQueryPlan {
  intent: SpendingIntent;
  category: string | null;
  merchant: string | null;
  month1: string | null; // YYYY-MM
  month2: string | null; // YYYY-MM
  dateFrom: string | null; // YYYY-MM-DD
  dateTo: string | null; // YYYY-MM-DD
  currency: string | null;
  limit: number;
}

export interface SupportingReceiptCitation {
  id: string;
  merchant_name: string | null;
  transaction_date: string | null;
  category: string | null;
  original_currency: string | null;
  total_amount: number | null;
  converted_amount: number | null;
  reporting_amount: number | null;
  reporting_currency: string;
  file_name: string;
}

export interface ChatMetricItem {
  label: string;
  value: string;
  sublabel?: string;
}

export interface SpendingAssistantAnswer {
  answer: string;
  intent: SpendingIntent;
  plannerMode: "gemini" | "deterministic";
  metrics: ChatMetricItem[];
  supportingReceipts: SupportingReceiptCitation[];
}

const planSchema = z.object({
  intent: z.enum([
    "total_spend",
    "category_spend",
    "merchant_ranking",
    "period_comparison",
    "foreign_currency_spend",
    "largest_transactions",
  ]),
  category: z.string().nullable().optional(),
  merchant: z.string().nullable().optional(),
  month1: z.string().regex(/^\d{4}-\d{2}$/).nullable().optional(),
  month2: z.string().regex(/^\d{4}-\d{2}$/).nullable().optional(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
  limit: z.number().int().min(1).max(20).optional().default(5),
});

const MONTH_NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

const CATEGORY_ALIASES: Array<[string[], string]> = [
  [["food", "dining", "meal", "meals", "restaurant", "coffee", "lunch", "dinner"], "Food & Dining"],
  [["travel", "flight", "uber", "taxi", "train", "commute", "fuel", "gas"], "Travel"],
  [["shopping", "retail", "clothes", "amazon", "store"], "Shopping"],
  [["health", "healthcare", "medical", "pharmacy", "doctor", "hospital"], "Healthcare"],
  [["hotel", "accommodation", "lodging", "airbnb", "stay"], "Accommodation"],
  [["entertainment", "movie", "concert", "streaming", "game"], "Entertainment"],
  [["utility", "utilities", "software", "saas", "internet", "phone", "subscription"], "Utilities & Software"],
];

function extractCategoryFromText(lower: string): string | null {
  for (const cat of EXPENSE_CATEGORIES) {
    if (lower.includes(cat.toLowerCase())) {
      return cat;
    }
  }
  for (const [keywords, cat] of CATEGORY_ALIASES) {
    if (keywords.some((kw) => new RegExp(`\\b${kw}\\b`, "i").test(lower))) {
      return cat;
    }
  }
  return null;
}

function monthBounds(ym: string): { start: string; end: string } {
  const [yStr, mStr] = ym.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    start: `${ym}-01`,
    end: `${ym}-${String(lastDay).padStart(2, "0")}`,
  };
}

function formatMonthHuman(ym: string): string {
  const [y, m] = ym.split("-");
  const d = new Date(Date.UTC(Number(y), Number(m) - 1, 1));
  return d.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function fallbackParseQuestion(
  question: string,
  referenceDateIso: string
): SpendingQueryPlan {
  const lower = question.toLowerCase();
  const refYear = Number(referenceDateIso.slice(0, 4));
  const refMonth = Number(referenceDateIso.slice(5, 7));

  const mentionedMonths: string[] = [];
  if (lower.includes("this month")) {
    mentionedMonths.push(referenceDateIso.slice(0, 7));
  }
  if (lower.includes("last month")) {
    const d = new Date(Date.UTC(refYear, refMonth - 2, 1));
    mentionedMonths.push(d.toISOString().slice(0, 7));
  }
  for (let i = 0; i < MONTH_NAMES.length; i++) {
    const name = MONTH_NAMES[i];
    const short = name.slice(0, 3);
    const rx = new RegExp(`\\b(${name}|${short})\\b(?:\\s+(\\d{4}))?`, "i");
    const match = lower.match(rx);
    if (match) {
      const year = match[2] ? Number(match[2]) : refYear;
      const ym = `${year}-${String(i + 1).padStart(2, "0")}`;
      if (!mentionedMonths.includes(ym)) {
        mentionedMonths.push(ym);
      }
    }
  }

  const category = extractCategoryFromText(lower);

  const countMatch = lower.match(/\b(top|largest|biggest)\s+(\d+)\b/);
  const limit = countMatch
    ? Math.min(20, Math.max(1, Number(countMatch[2])))
    : lower.includes("five")
      ? 5
      : lower.includes("ten")
        ? 10
        : 5;

  let intent: SpendingIntent = "total_spend";
  if (
    (lower.includes("compare") || lower.includes("between")) &&
    mentionedMonths.length >= 2
  ) {
    intent = "period_comparison";
  } else if (
    lower.includes("foreign") ||
    lower.includes("other currenc") ||
    lower.includes("non-")
  ) {
    intent = "foreign_currency_spend";
  } else if (
    lower.includes("which merchant") ||
    lower.includes("top merchant") ||
    lower.includes("most money") ||
    lower.includes("spent the most at")
  ) {
    intent = "merchant_ranking";
  } else if (
    lower.includes("largest") ||
    lower.includes("biggest") ||
    lower.includes("highest transaction") ||
    lower.includes("top transaction")
  ) {
    intent = "largest_transactions";
  } else if (category) {
    intent = "category_spend";
  }

  return {
    intent,
    category,
    merchant: null,
    month1: mentionedMonths[0] ?? null,
    month2: mentionedMonths[1] ?? null,
    dateFrom: null,
    dateTo: null,
    currency: null,
    limit,
  };
}

async function planWithGemini(
  question: string,
  referenceDateIso: string
): Promise<SpendingQueryPlan | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: getGeminiModel(),
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `Reference today's date: ${referenceDateIso}\nUser question: ${question}`,
            },
          ],
        },
      ],
      config: {
        temperature: 0,
        systemInstruction: [
          "You convert a user's expense question into a structured database query plan JSON.",
          "NEVER answer the question or invent numbers. Output ONLY the structured query fields.",
          `Valid categories: ${EXPENSE_CATEGORIES.join(", ")}.`,
          "Use YYYY-MM for month1/month2 (e.g., if user asks about December and reference year is 2026, return 2026-12).",
          "Use intent='period_comparison' when comparing two months (put them in month1 and month2).",
          "Use intent='foreign_currency_spend' when asking about foreign currencies.",
          "Use intent='merchant_ranking' when asking which merchant received the most money or top merchants.",
          "Use intent='largest_transactions' when asking for largest/biggest/highest transactions.",
          "Use intent='category_spend' when filtering by a category.",
          "Use intent='total_spend' otherwise.",
        ].join("\n"),
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            intent: { type: Type.STRING },
            category: { type: Type.STRING, nullable: true },
            merchant: { type: Type.STRING, nullable: true },
            month1: { type: Type.STRING, nullable: true },
            month2: { type: Type.STRING, nullable: true },
            dateFrom: { type: Type.STRING, nullable: true },
            dateTo: { type: Type.STRING, nullable: true },
            currency: { type: Type.STRING, nullable: true },
            limit: { type: Type.INTEGER },
          },
          required: ["intent"],
        },
      },
    });

    if (!response.text) return null;
    const raw = JSON.parse(response.text);
    const parsed = planSchema.safeParse(raw);
    if (!parsed.success) return null;

    const matchedCategory = parsed.data.category
      ? EXPENSE_CATEGORIES.find(
          (c) => c.toLowerCase() === parsed.data.category!.toLowerCase()
        ) ?? extractCategoryFromText(parsed.data.category.toLowerCase())
      : null;

    return {
      intent: parsed.data.intent,
      category: matchedCategory,
      merchant: parsed.data.merchant ?? null,
      month1: parsed.data.month1 ?? null,
      month2: parsed.data.month2 ?? null,
      dateFrom: parsed.data.dateFrom ?? null,
      dateTo: parsed.data.dateTo ?? null,
      currency: parsed.data.currency ?? null,
      limit: parsed.data.limit ?? 5,
    };
  } catch {
    return null;
  }
}

interface DbReceiptQueryRow {
  id: string;
  merchant_name: string | null;
  transaction_date: string | null;
  created_at: string;
  category: string | null;
  original_currency: string | null;
  total_amount: string | null;
  converted_amount: string | null;
  reporting_currency: string | null;
  file_name: string;
}

function toCitation(
  row: DbReceiptQueryRow,
  userCurrency: string
): SupportingReceiptCitation {
  const totalAmt = row.total_amount !== null ? Number(row.total_amount) : null;
  const convAmt =
    row.converted_amount !== null ? Number(row.converted_amount) : null;

  let reportingAmt: number | null = null;
  if (
    convAmt !== null &&
    row.reporting_currency?.toUpperCase() === userCurrency.toUpperCase()
  ) {
    reportingAmt = convAmt;
  } else if (
    totalAmt !== null &&
    row.original_currency?.toUpperCase() === userCurrency.toUpperCase()
  ) {
    reportingAmt = totalAmt;
  }

  return {
    id: row.id,
    merchant_name: row.merchant_name,
    transaction_date: toIsoDateString(row.transaction_date),
    category: row.category,
    original_currency: row.original_currency,
    total_amount: totalAmt,
    converted_amount: convAmt,
    reporting_amount: reportingAmt !== null ? round2(reportingAmt) : null,
    reporting_currency: userCurrency,
    file_name: row.file_name,
  };
}

export async function answerSpendingQuestion(params: {
  userId: string;
  reportingCurrency: string;
  question: string;
}): Promise<SpendingAssistantAnswer> {
  const { userId, reportingCurrency, question } = params;
  const todayIso = new Date().toISOString().slice(0, 10);

  let plannerMode: "gemini" | "deterministic" = "deterministic";
  let plan: SpendingQueryPlan | null = null;

  if (isGeminiConfigured()) {
    plan = await planWithGemini(question, todayIso);
    if (plan) plannerMode = "gemini";
  }

  if (!plan) {
    plan = fallbackParseQuestion(question, todayIso);
    plannerMode = "deterministic";
  }

  return withUserDb(userId, async (client) => {
    const baseSelect = `
      select id,
             merchant_name,
             transaction_date::text,
             created_at::text,
             category,
             original_currency,
             total_amount::text,
             converted_amount::text,
             reporting_currency,
             file_name
      from public.receipts`;

    // 1. Period Comparison (e.g. November vs December)
    if (plan.intent === "period_comparison" && plan.month1 && plan.month2) {
      const b1 = monthBounds(plan.month1);
      const b2 = monthBounds(plan.month2);

      const r1 = await client.query<DbReceiptQueryRow>(
        `${baseSelect}
         where user_id = $1
           and is_duplicate_of is null
           and coalesce(transaction_date, created_at::date) between $2::date and $3::date
         order by coalesce(transaction_date, created_at::date) desc`,
        [userId, b1.start, b1.end]
      );
      const r2 = await client.query<DbReceiptQueryRow>(
        `${baseSelect}
         where user_id = $1
           and is_duplicate_of is null
           and coalesce(transaction_date, created_at::date) between $2::date and $3::date
         order by coalesce(transaction_date, created_at::date) desc`,
        [userId, b2.start, b2.end]
      );

      const c1 = r1.rows.map((r) => toCitation(r, reportingCurrency));
      const c2 = r2.rows.map((r) => toCitation(r, reportingCurrency));
      const sum1 = round2(
        c1.reduce((acc, r) => acc + (r.reporting_amount ?? 0), 0)
      );
      const sum2 = round2(
        c2.reduce((acc, r) => acc + (r.reporting_amount ?? 0), 0)
      );
      const diff = round2(sum2 - sum1);
      const pctText =
        sum1 > 0
          ? `${diff >= 0 ? "+" : ""}${round2((diff / sum1) * 100)}%`
          : "n/a";

      const m1Label = formatMonthHuman(plan.month1);
      const m2Label = formatMonthHuman(plan.month2);

      const answer = `In ${m1Label}, you spent ${formatCurrency(
        sum1,
        reportingCurrency
      )} across ${c1.length} receipt(s). In ${m2Label}, you spent ${formatCurrency(
        sum2,
        reportingCurrency
      )} across ${c2.length} receipt(s) — a difference of ${
        diff >= 0 ? "+" : ""
      }${formatCurrency(diff, reportingCurrency)} (${pctText}).`;

      return {
        answer,
        intent: plan.intent,
        plannerMode,
        metrics: [
          {
            label: m1Label,
            value: formatCurrency(sum1, reportingCurrency),
            sublabel: `${c1.length} receipt(s)`,
          },
          {
            label: m2Label,
            value: formatCurrency(sum2, reportingCurrency),
            sublabel: `${c2.length} receipt(s)`,
          },
          {
            label: "Change",
            value: `${diff >= 0 ? "+" : ""}${formatCurrency(
              diff,
              reportingCurrency
            )}`,
            sublabel: pctText,
          },
        ],
        supportingReceipts: [...c2, ...c1].slice(0, 12),
      };
    }

    // 2. Foreign Currency Expenditure
    if (plan.intent === "foreign_currency_spend") {
      const res = await client.query<DbReceiptQueryRow>(
        `${baseSelect}
         where user_id = $1
           and is_duplicate_of is null
           and original_currency is not null
           and upper(original_currency) <> upper($2)
         order by coalesce(transaction_date, created_at::date) desc`,
        [userId, reportingCurrency]
      );

      const citations = res.rows.map((r) => toCitation(r, reportingCurrency));
      const totalConverted = round2(
        citations.reduce((acc, r) => acc + (r.reporting_amount ?? 0), 0)
      );

      const byCurr = new Map<string, { orig: number; conv: number; count: number }>();
      for (const c of citations) {
        const code = (c.original_currency || "UNK").toUpperCase();
        const entry = byCurr.get(code) ?? { orig: 0, conv: 0, count: 0 };
        entry.orig += c.total_amount ?? 0;
        entry.conv += c.reporting_amount ?? 0;
        entry.count += 1;
        byCurr.set(code, entry);
      }

      const breakdown = Array.from(byCurr.entries())
        .map(
          ([code, v]) =>
            `${code}: ${formatCurrency(v.orig, code)} (${formatCurrency(
              v.conv,
              reportingCurrency
            )})`
        )
        .join("; ");

      const answer =
        citations.length === 0
          ? `You have no receipts recorded in currencies other than ${reportingCurrency}.`
          : `Across ${citations.length} foreign-currency receipt(s), your total converted spend is ${formatCurrency(
              totalConverted,
              reportingCurrency
            )}${breakdown ? ` — ${breakdown}` : ""}.`;

      return {
        answer,
        intent: plan.intent,
        plannerMode,
        metrics: [
          {
            label: `Foreign Spend (${reportingCurrency})`,
            value: formatCurrency(totalConverted, reportingCurrency),
            sublabel: `${citations.length} receipt(s)`,
          },
          {
            label: "Foreign Currencies",
            value: String(byCurr.size),
            sublabel: Array.from(byCurr.keys()).join(", ") || "None",
          },
        ],
        supportingReceipts: citations.slice(0, 12),
      };
    }

    // Build shared date/category/merchant conditions for remaining intents
    const conditions: string[] = ["user_id = $1", "is_duplicate_of is null"];
    const queryParams: unknown[] = [userId];

    if (plan.month1) {
      const b = monthBounds(plan.month1);
      queryParams.push(b.start, b.end);
      conditions.push(
        `coalesce(transaction_date, created_at::date) between $${
          queryParams.length - 1
        }::date and $${queryParams.length}::date`
      );
    } else if (plan.dateFrom || plan.dateTo) {
      if (plan.dateFrom) {
        queryParams.push(plan.dateFrom);
        conditions.push(
          `coalesce(transaction_date, created_at::date) >= $${queryParams.length}::date`
        );
      }
      if (plan.dateTo) {
        queryParams.push(plan.dateTo);
        conditions.push(
          `coalesce(transaction_date, created_at::date) <= $${queryParams.length}::date`
        );
      }
    }

    if (plan.category) {
      queryParams.push(plan.category);
      conditions.push(`category = $${queryParams.length}`);
    }
    if (plan.merchant) {
      queryParams.push(`%${plan.merchant}%`);
      conditions.push(`coalesce(merchant_name, '') ilike $${queryParams.length}`);
    }
    if (plan.currency) {
      queryParams.push(plan.currency);
      conditions.push(`upper(coalesce(original_currency, '')) = $${queryParams.length}`);
    }

    const res = await client.query<DbReceiptQueryRow>(
      `${baseSelect}
       where ${conditions.join(" and ")}
       order by coalesce(transaction_date, created_at::date) desc, created_at desc`,
      queryParams
    );

    const citations = res.rows.map((r) => toCitation(r, reportingCurrency));

    // 3. Merchant Ranking
    if (plan.intent === "merchant_ranking") {
      const merchantMap = new Map<
        string,
        { total: number; count: number; receipts: SupportingReceiptCitation[] }
      >();
      for (const c of citations) {
        const name = c.merchant_name?.trim() || "Unidentified merchant";
        const entry = merchantMap.get(name) ?? {
          total: 0,
          count: 0,
          receipts: [],
        };
        entry.total += c.reporting_amount ?? 0;
        entry.count += 1;
        entry.receipts.push(c);
        merchantMap.set(name, entry);
      }

      const ranked = Array.from(merchantMap.entries())
        .map(([merchant, v]) => ({
          merchant,
          total: round2(v.total),
          count: v.count,
          receipts: v.receipts,
        }))
        .sort((a, b) => b.total - a.total)
        .slice(0, plan.limit);

      if (ranked.length === 0) {
        return {
          answer: "No matching receipts were found in your ledger.",
          intent: plan.intent,
          plannerMode,
          metrics: [],
          supportingReceipts: [],
        };
      }

      const top = ranked[0];
      const answer = `${top.merchant} received the most money: ${formatCurrency(
        top.total,
        reportingCurrency
      )} across ${top.count} receipt(s).`;

      return {
        answer,
        intent: plan.intent,
        plannerMode,
        metrics: ranked.slice(0, 3).map((r, i) => ({
          label: `#${i + 1} ${r.merchant}`,
          value: formatCurrency(r.total, reportingCurrency),
          sublabel: `${r.count} receipt(s)`,
        })),
        supportingReceipts: top.receipts.slice(0, 10),
      };
    }

    // 4. Largest Transactions
    if (plan.intent === "largest_transactions") {
      const sorted = [...citations]
        .filter((c) => c.reporting_amount !== null)
        .sort((a, b) => (b.reporting_amount ?? 0) - (a.reporting_amount ?? 0))
        .slice(0, plan.limit);

      if (sorted.length === 0) {
        return {
          answer: "No transactions with readable amounts were found.",
          intent: plan.intent,
          plannerMode,
          metrics: [],
          supportingReceipts: [],
        };
      }

      const top = sorted[0];
      const listSummary = sorted
        .map(
          (t, i) =>
            `${i + 1}. ${t.merchant_name ?? "Unidentified"} (${formatCurrency(
              t.reporting_amount,
              reportingCurrency
            )})`
        )
        .join(", ");

      return {
        answer: `Your ${sorted.length} largest transaction(s): ${listSummary}.`,
        intent: plan.intent,
        plannerMode,
        metrics: [
          {
            label: "Largest Single Expense",
            value: formatCurrency(top.reporting_amount, reportingCurrency),
            sublabel: top.merchant_name ?? "Unidentified",
          },
          {
            label: "Combined Top Total",
            value: formatCurrency(
              round2(
                sorted.reduce((s, r) => s + (r.reporting_amount ?? 0), 0)
              ),
              reportingCurrency
            ),
            sublabel: `Top ${sorted.length} receipts`,
          },
        ],
        supportingReceipts: sorted,
      };
    }

    // 5. Total Spend / Category Spend
    const totalSpend = round2(
      citations.reduce((acc, c) => acc + (c.reporting_amount ?? 0), 0)
    );
    const unconverted = citations.filter(
      (c) => c.total_amount !== null && c.reporting_amount === null
    ).length;

    const scopeParts: string[] = [];
    if (plan.category) scopeParts.push(`on ${plan.category}`);
    if (plan.merchant) scopeParts.push(`at "${plan.merchant}"`);
    if (plan.month1) scopeParts.push(`in ${formatMonthHuman(plan.month1)}`);
    else if (plan.dateFrom || plan.dateTo) {
      scopeParts.push(
        `between ${plan.dateFrom ?? "start"} and ${plan.dateTo ?? "today"}`
      );
    }

    const scopeText =
      scopeParts.length > 0 ? ` ${scopeParts.join(" ")}` : " overall";

    const answer =
      citations.length === 0
        ? `No receipts found${scopeText}.`
        : `You spent ${formatCurrency(
            totalSpend,
            reportingCurrency
          )}${scopeText} across ${citations.length} receipt(s).${
            unconverted > 0
              ? ` (${unconverted} receipt(s) excluded because FX conversion is unavailable.)`
              : ""
          }`;

    return {
      answer,
      intent: plan.intent,
      plannerMode,
      metrics: [
        {
          label: `Total${plan.category ? ` (${plan.category})` : ""}`,
          value: formatCurrency(totalSpend, reportingCurrency),
          sublabel: plan.month1 ? formatMonthHuman(plan.month1) : "All dates",
        },
        {
          label: "Matching Receipts",
          value: String(citations.length),
          sublabel:
            citations.length > 0
              ? `Avg ${formatCurrency(
                  round2(totalSpend / citations.length),
                  reportingCurrency
                )}`
              : undefined,
        },
      ],
      supportingReceipts: citations.slice(0, 12),
    };
  });
}
