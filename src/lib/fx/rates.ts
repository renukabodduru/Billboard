import type { PoolClient } from "pg";
import { query, queryOne } from "@/lib/db";
import { isValidIsoCurrency } from "@/lib/receipts/validation";
import { toIsoDateString } from "@/lib/utils";

export interface HistoricalFxQuote {
  baseCurrency: string;
  targetCurrency: string;
  requestedDate: string;
  effectiveDate: string;
  rate: number;
  isFallback: boolean;
  source: string;
  fallbackReason?: string;
}

const FX_TIMEOUT_MS = 8_000;

function todayUtcIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function getFrankfurterBaseUrl(): string {
  return (
    process.env.FRANKFURTER_API_URL?.replace(/\/+$/, "") ||
    "https://api.frankfurter.app"
  );
}

async function fetchJsonWithTimeout<T>(url: string): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FX_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function cacheExchangeRate(quote: HistoricalFxQuote): Promise<void> {
  try {
    await query(
      `insert into public.exchange_rates
       (base_currency, target_currency, requested_date, effective_date, rate, is_fallback, source)
       values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (base_currency, target_currency, requested_date, source)
       do update set
         effective_date = excluded.effective_date,
         rate = excluded.rate,
         is_fallback = excluded.is_fallback,
         fetched_at = now()`,
      [
        quote.baseCurrency,
        quote.targetCurrency,
        quote.requestedDate,
        quote.effectiveDate,
        quote.rate,
        quote.isFallback,
        quote.source,
      ]
    );
  } catch {
    // Non-fatal if DB caching fails or DB is unavailable in unit tests
  }
}

interface FrankfurterResponse {
  amount: number;
  base: string;
  date: string;
  rates: Record<string, number>;
}

interface OpenErApiResponse {
  result: string;
  time_last_update_utc?: string;
  rates?: Record<string, number>;
}

export async function getHistoricalExchangeRate(params: {
  baseCurrency: string;
  targetCurrency: string;
  transactionDate: string | null;
}): Promise<HistoricalFxQuote | null> {
  const base = params.baseCurrency.trim().toUpperCase();
  const target = params.targetCurrency.trim().toUpperCase();

  if (!isValidIsoCurrency(base) || !isValidIsoCurrency(target)) {
    return null;
  }

  const today = todayUtcIso();
  const hasDate = Boolean(
    params.transactionDate && /^\d{4}-\d{2}-\d{2}$/.test(params.transactionDate)
  );
  const requestedDate = hasDate ? params.transactionDate! : today;

  if (base === target) {
    return {
      baseCurrency: base,
      targetCurrency: target,
      requestedDate,
      effectiveDate: requestedDate,
      rate: 1,
      isFallback: false,
      source: "identity",
    };
  }

  // 1. Check PostgreSQL cache for exact date match
  try {
    const cached = await queryOne<{
      effective_date: string;
      rate: string;
      is_fallback: boolean;
      source: string;
    }>(
      `select effective_date::text, rate::text, is_fallback, source
       from public.exchange_rates
       where base_currency = $1
         and target_currency = $2
         and requested_date = $3
       order by is_fallback asc, fetched_at desc
       limit 1`,
      [base, target, requestedDate]
    );

    if (cached && Number(cached.rate) > 0) {
      return {
        baseCurrency: base,
        targetCurrency: target,
        requestedDate,
        effectiveDate: toIsoDateString(cached.effective_date) ?? requestedDate,
        rate: Number(cached.rate),
        isFallback: cached.is_fallback,
        source: cached.source,
        fallbackReason: cached.is_fallback
          ? `Using cached fallback rate from ${
              toIsoDateString(cached.effective_date) ?? requestedDate
            }.`
          : undefined,
      };
    }
  } catch {
    // Proceed to live FX API lookup if cache query fails
  }

  const frankfurterUrl = getFrankfurterBaseUrl();
  const isFutureDate = requestedDate > today;
  const endpointDate = !hasDate || isFutureDate ? "latest" : requestedDate;

  // 2. Query Frankfurter primary historical API
  const primaryData = await fetchJsonWithTimeout<FrankfurterResponse>(
    `${frankfurterUrl}/${endpointDate}?from=${encodeURIComponent(
      base
    )}&to=${encodeURIComponent(target)}`
  );

  if (primaryData?.rates && typeof primaryData.rates[target] === "number") {
    const effectiveDate = primaryData.date || today;
    const isFallback =
      !hasDate || isFutureDate || effectiveDate !== requestedDate;
    const fallbackReason = !hasDate
      ? `Transaction date missing; used Frankfurter latest rate (${effectiveDate}).`
      : isFutureDate
        ? `Transaction date is in the future; used Frankfurter latest rate (${effectiveDate}).`
        : effectiveDate !== requestedDate
          ? `No ECB quote on ${requestedDate} (weekend/holiday); used prior business day ${effectiveDate}.`
          : undefined;

    const quote: HistoricalFxQuote = {
      baseCurrency: base,
      targetCurrency: target,
      requestedDate,
      effectiveDate,
      rate: primaryData.rates[target],
      isFallback,
      source: isFallback && endpointDate === "latest"
        ? "frankfurter-latest-fallback"
        : "frankfurter",
      fallbackReason,
    };

    await cacheExchangeRate(quote);
    return quote;
  }

  // 3. Fallback to Frankfurter /latest if specific historical date failed
  if (endpointDate !== "latest") {
    const latestData = await fetchJsonWithTimeout<FrankfurterResponse>(
      `${frankfurterUrl}/latest?from=${encodeURIComponent(
        base
      )}&to=${encodeURIComponent(target)}`
    );

    if (latestData?.rates && typeof latestData.rates[target] === "number") {
      const effectiveDate = latestData.date || today;
      const quote: HistoricalFxQuote = {
        baseCurrency: base,
        targetCurrency: target,
        requestedDate,
        effectiveDate,
        rate: latestData.rates[target],
        isFallback: true,
        source: "frankfurter-latest-fallback",
        fallbackReason: `Historical rate for ${requestedDate} unavailable; used Frankfurter latest rate (${effectiveDate}).`,
      };
      await cacheExchangeRate(quote);
      return quote;
    }
  }

  // 4. Secondary fallback for non-ECB currencies (e.g. AED, PKR, NPR)
  const secondaryData = await fetchJsonWithTimeout<OpenErApiResponse>(
    `https://open.er-api.com/v6/latest/${encodeURIComponent(base)}`
  );

  if (
    secondaryData?.result === "success" &&
    secondaryData.rates &&
    typeof secondaryData.rates[target] === "number"
  ) {
    const quote: HistoricalFxQuote = {
      baseCurrency: base,
      targetCurrency: target,
      requestedDate,
      effectiveDate: today,
      rate: secondaryData.rates[target],
      isFallback: true,
      source: "open-er-api-fallback",
      fallbackReason: `${base}/${target} unavailable in Frankfurter ECB feed; used spot fallback rate (${today}).`,
    };
    await cacheExchangeRate(quote);
    return quote;
  }

  // 5. Nearest DB cache fallback if APIs are offline
  try {
    const nearest = await queryOne<{
      effective_date: string;
      rate: string;
    }>(
      `select effective_date::text, rate::text
       from public.exchange_rates
       where base_currency = $1 and target_currency = $2
       order by abs(effective_date - $3::date) asc, fetched_at desc
       limit 1`,
      [base, target, requestedDate]
    );

    if (nearest && Number(nearest.rate) > 0) {
      const eff = toIsoDateString(nearest.effective_date) ?? requestedDate;
      return {
        baseCurrency: base,
        targetCurrency: target,
        requestedDate,
        effectiveDate: eff,
        rate: Number(nearest.rate),
        isFallback: true,
        source: "db-cache-fallback",
        fallbackReason: `Live FX API unreachable; used closest cached rate from ${eff}.`,
      };
    }
  } catch {
    // Fall through to unavailable
  }

  return null;
}

export function calculateConvertedAmount(
  originalAmount: number,
  rate: number
): number {
  return Math.round(originalAmount * rate * 100) / 100;
}

export interface ReceiptConversionResult {
  reportingCurrency: string;
  exchangeRate: number | null;
  convertedAmount: number | null;
  exchangeRateDate: string | null;
  isFallbackRate: boolean;
  rateSource: string;
  fallbackReason?: string;
}

export async function convertReceiptCurrency(params: {
  totalAmount: number | null;
  originalCurrency: string | null;
  transactionDate: string | null;
  reportingCurrency: string;
}): Promise<ReceiptConversionResult> {
  const target = params.reportingCurrency.trim().toUpperCase();

  if (
    params.totalAmount === null ||
    !Number.isFinite(params.totalAmount) ||
    params.totalAmount <= 0 ||
    !params.originalCurrency ||
    !isValidIsoCurrency(params.originalCurrency) ||
    !isValidIsoCurrency(target)
  ) {
    const reason =
      params.totalAmount === null ||
      !Number.isFinite(params.totalAmount) ||
      params.totalAmount <= 0
        ? "Invalid or non-positive total amount; FX conversion skipped."
        : !params.originalCurrency
          ? "Original currency missing; FX conversion skipped."
          : `Invalid currency code (${params.originalCurrency || target}); FX conversion skipped.`;

    return {
      reportingCurrency: target,
      exchangeRate: null,
      convertedAmount: null,
      exchangeRateDate: null,
      isFallbackRate: false,
      rateSource: "unavailable",
      fallbackReason: reason,
    };
  }

  const quote = await getHistoricalExchangeRate({
    baseCurrency: params.originalCurrency,
    targetCurrency: target,
    transactionDate: params.transactionDate,
  });

  if (!quote) {
    return {
      reportingCurrency: target,
      exchangeRate: null,
      convertedAmount: null,
      exchangeRateDate: null,
      isFallbackRate: true,
      rateSource: "unavailable",
      fallbackReason: `Could not retrieve an exchange rate for ${params.originalCurrency} → ${target}.`,
    };
  }

  return {
    reportingCurrency: target,
    exchangeRate: quote.rate,
    convertedAmount: calculateConvertedAmount(params.totalAmount, quote.rate),
    exchangeRateDate: quote.effectiveDate,
    isFallbackRate: quote.isFallback,
    rateSource: quote.source,
    fallbackReason: quote.fallbackReason,
  };
}

export async function persistReceiptConversion(
  client: PoolClient,
  params: {
    userId: string;
    receiptId: string;
    conversion: ReceiptConversionResult;
  }
): Promise<void> {
  await client.query(
    `update public.receipts
     set reporting_currency = $1,
         exchange_rate = $2,
         converted_amount = $3,
         exchange_rate_date = $4,
         is_fallback_rate = $5,
         rate_source = $6
     where id = $7 and user_id = $8`,
    [
      params.conversion.reportingCurrency,
      params.conversion.exchangeRate,
      params.conversion.convertedAmount,
      params.conversion.exchangeRateDate,
      params.conversion.isFallbackRate,
      params.conversion.rateSource,
      params.receiptId,
      params.userId,
    ]
  );
}
