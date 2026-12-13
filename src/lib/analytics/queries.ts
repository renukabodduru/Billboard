import { withUserDb } from "@/lib/db";
import { toIsoDateString } from "@/lib/utils";

export interface AnalyticsFilters {
  from?: string;
  to?: string;
  category?: string;
  merchant?: string;
  currency?: string;
}

export interface CategorySpendPoint {
  category: string;
  amount: number;
  count: number;
  sharePct: number;
}

export interface TimeSeriesSpendPoint {
  period: string;
  label: string;
  amount: number;
  count: number;
}

export interface CurrencyDistributionPoint {
  currency: string;
  originalTotal: number;
  convertedTotal: number;
  count: number;
  sharePct: number;
}

export interface LargestTransactionItem {
  id: string;
  merchant_name: string | null;
  transaction_date: string | null;
  category: string | null;
  original_currency: string | null;
  total_amount: number | null;
  converted_amount: number | null;
  reporting_amount: number;
  reporting_currency: string;
  file_name: string;
}

export interface AnalyticsPayload {
  summary: {
    reportingCurrency: string;
    totalExpenditure: number;
    totalTax: number;
    receiptCount: number;
    averageTransaction: number;
    unconvertedCount: number;
    monthlyBudget: number | null;
  };
  byCategory: CategorySpendPoint[];
  byWeek: TimeSeriesSpendPoint[];
  byMonth: TimeSeriesSpendPoint[];
  largestTransactions: LargestTransactionItem[];
  currencyDistribution: CurrencyDistributionPoint[];
  filterOptions: {
    merchants: string[];
    currencies: string[];
  };
}

interface RawAnalyticsRow {
  id: string;
  merchant_name: string | null;
  transaction_date: string | null;
  created_at: string;
  category: string | null;
  original_currency: string | null;
  total_amount: string | null;
  tax_amount: string | null;
  converted_amount: string | null;
  exchange_rate: string | null;
  reporting_currency: string | null;
  file_name: string;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function getIsoWeekStart(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  const day = date.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  date.setUTCDate(date.getUTCDate() + diffToMonday);
  return date.toISOString().slice(0, 10);
}

function formatMonthLabel(ym: string): string {
  const [year, month] = ym.split("-");
  const d = new Date(Date.UTC(Number(year), Number(month) - 1, 1));
  return d.toLocaleDateString("en-US", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  });
}

function formatShortDate(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export async function getExpenseAnalytics(
  userId: string,
  reportingCurrency: string,
  monthlyBudget: number | null,
  filters: AnalyticsFilters
): Promise<AnalyticsPayload> {
  const conditions: string[] = ["user_id = $1", "is_duplicate_of is null"];
  const params: unknown[] = [userId];

  if (filters.from) {
    params.push(filters.from);
    conditions.push(
      `coalesce(transaction_date, created_at::date) >= $${params.length}::date`
    );
  }
  if (filters.to) {
    params.push(filters.to);
    conditions.push(
      `coalesce(transaction_date, created_at::date) <= $${params.length}::date`
    );
  }
  if (filters.category && filters.category !== "all") {
    params.push(filters.category);
    conditions.push(`category = $${params.length}`);
  }
  if (filters.merchant && filters.merchant !== "all") {
    params.push(`%${filters.merchant}%`);
    conditions.push(`coalesce(merchant_name, '') ilike $${params.length}`);
  }
  if (filters.currency && filters.currency !== "all") {
    params.push(filters.currency.toUpperCase());
    conditions.push(`upper(coalesce(original_currency, '')) = $${params.length}`);
  }

  const { rows, merchants, currencies } = await withUserDb(
    userId,
    async (client) => {
      const rowsRes = await client.query<RawAnalyticsRow>(
        `select id,
                merchant_name,
                transaction_date::text,
                created_at::text,
                category,
                original_currency,
                total_amount::text,
                tax_amount::text,
                converted_amount::text,
                exchange_rate::text,
                reporting_currency,
                file_name
         from public.receipts
         where ${conditions.join(" and ")}
         order by coalesce(transaction_date, created_at::date) desc, created_at desc`,
        params
      );
      const merchantsRes = await client.query<{ merchant_name: string }>(
        `select distinct trim(merchant_name) as merchant_name
         from public.receipts
         where user_id = $1 and merchant_name is not null and trim(merchant_name) <> ''
         order by 1 asc`,
        [userId]
      );
      const currenciesRes = await client.query<{ code: string }>(
        `select distinct upper(original_currency) as code
         from public.receipts
         where user_id = $1 and original_currency is not null
         order by 1 asc`,
        [userId]
      );

      return {
        rows: rowsRes.rows,
        merchants: merchantsRes.rows.map((r) => r.merchant_name),
        currencies: currenciesRes.rows.map((r) => r.code),
      };
    }
  );

  let totalExpenditure = 0;
  let totalTax = 0;
  let unconvertedCount = 0;

  const categoryMap = new Map<string, { amount: number; count: number }>();
  const weekMap = new Map<string, { amount: number; count: number }>();
  const monthMap = new Map<string, { amount: number; count: number }>();
  const currencyMap = new Map<
    string,
    { originalTotal: number; convertedTotal: number; count: number }
  >();
  const transactionsWithValue: LargestTransactionItem[] = [];

  for (const row of rows) {
    const totalAmt =
      row.total_amount !== null ? Number(row.total_amount) : null;
    const taxAmt = row.tax_amount !== null ? Number(row.tax_amount) : null;
    const convAmt =
      row.converted_amount !== null ? Number(row.converted_amount) : null;
    const exRate =
      row.exchange_rate !== null ? Number(row.exchange_rate) : null;

    let effectiveAmount: number | null = null;
    if (
      convAmt !== null &&
      row.reporting_currency?.toUpperCase() === reportingCurrency.toUpperCase()
    ) {
      effectiveAmount = convAmt;
    } else if (
      totalAmt !== null &&
      row.original_currency?.toUpperCase() === reportingCurrency.toUpperCase()
    ) {
      effectiveAmount = totalAmt;
    }

    if (effectiveAmount === null) {
      if (totalAmt !== null) unconvertedCount++;
      continue;
    }

    totalExpenditure += effectiveAmount;

    if (taxAmt !== null) {
      if (row.original_currency?.toUpperCase() === reportingCurrency.toUpperCase()) {
        totalTax += taxAmt;
      } else if (
        exRate !== null &&
        row.reporting_currency?.toUpperCase() === reportingCurrency.toUpperCase()
      ) {
        totalTax += taxAmt * exRate;
      }
    }

    const cat = row.category || "Uncategorized";
    const catEntry = categoryMap.get(cat) ?? { amount: 0, count: 0 };
    catEntry.amount += effectiveAmount;
    catEntry.count += 1;
    categoryMap.set(cat, catEntry);

    const effectiveDate =
      toIsoDateString(row.transaction_date) ??
      toIsoDateString(row.created_at) ??
      new Date().toISOString().slice(0, 10);

    const weekStart = getIsoWeekStart(effectiveDate);
    const weekEntry = weekMap.get(weekStart) ?? { amount: 0, count: 0 };
    weekEntry.amount += effectiveAmount;
    weekEntry.count += 1;
    weekMap.set(weekStart, weekEntry);

    const monthKey = effectiveDate.slice(0, 7);
    const monthEntry = monthMap.get(monthKey) ?? { amount: 0, count: 0 };
    monthEntry.amount += effectiveAmount;
    monthEntry.count += 1;
    monthMap.set(monthKey, monthEntry);

    const origCurr = (row.original_currency || reportingCurrency).toUpperCase();
    const currEntry = currencyMap.get(origCurr) ?? {
      originalTotal: 0,
      convertedTotal: 0,
      count: 0,
    };
    currEntry.originalTotal += totalAmt ?? 0;
    currEntry.convertedTotal += effectiveAmount;
    currEntry.count += 1;
    currencyMap.set(origCurr, currEntry);

    transactionsWithValue.push({
      id: row.id,
      merchant_name: row.merchant_name,
      transaction_date: toIsoDateString(row.transaction_date),
      category: row.category,
      original_currency: row.original_currency,
      total_amount: totalAmt,
      converted_amount: convAmt,
      reporting_amount: round2(effectiveAmount),
      reporting_currency: reportingCurrency,
      file_name: row.file_name,
    });
  }

  totalExpenditure = round2(totalExpenditure);
  totalTax = round2(totalTax);
  const receiptCount = transactionsWithValue.length;
  const averageTransaction =
    receiptCount > 0 ? round2(totalExpenditure / receiptCount) : 0;

  const byCategory: CategorySpendPoint[] = Array.from(categoryMap.entries())
    .map(([category, v]) => ({
      category,
      amount: round2(v.amount),
      count: v.count,
      sharePct:
        totalExpenditure > 0
          ? round2((v.amount / totalExpenditure) * 100)
          : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  const byWeek: TimeSeriesSpendPoint[] = Array.from(weekMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, v]) => ({
      period,
      label: formatShortDate(period),
      amount: round2(v.amount),
      count: v.count,
    }));

  const byMonth: TimeSeriesSpendPoint[] = Array.from(monthMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, v]) => ({
      period,
      label: formatMonthLabel(period),
      amount: round2(v.amount),
      count: v.count,
    }));

  const currencyDistribution: CurrencyDistributionPoint[] = Array.from(
    currencyMap.entries()
  )
    .map(([currency, v]) => ({
      currency,
      originalTotal: round2(v.originalTotal),
      convertedTotal: round2(v.convertedTotal),
      count: v.count,
      sharePct:
        totalExpenditure > 0
          ? round2((v.convertedTotal / totalExpenditure) * 100)
          : 0,
    }))
    .sort((a, b) => b.convertedTotal - a.convertedTotal);

  const largestTransactions = [...transactionsWithValue]
    .sort((a, b) => b.reporting_amount - a.reporting_amount)
    .slice(0, 8);

  return {
    summary: {
      reportingCurrency,
      totalExpenditure,
      totalTax,
      receiptCount,
      averageTransaction,
      unconvertedCount,
      monthlyBudget,
    },
    byCategory,
    byWeek,
    byMonth,
    largestTransactions,
    currencyDistribution,
    filterOptions: {
      merchants,
      currencies,
    },
  };
}
