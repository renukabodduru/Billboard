import { GoogleGenAI, Type } from "@google/genai";
import { z } from "zod";
import { EXPENSE_CATEGORIES } from "@/lib/utils";
import type { ConfidenceScores } from "@/types/database";

const lineItemSchema = z.object({
  description: z.string().trim().max(300),
  quantity: z.number().finite().nullable().optional(),
  unit_price: z.number().finite().nullable().optional(),
  amount: z.number().finite().nullable().optional(),
});

const rawGeminiReceiptSchema = z.object({
  merchant: z.string().trim().nullable().optional(),
  date: z.string().trim().nullable().optional(),
  total: z.number().finite().nullable().optional(),
  currency: z.string().trim().nullable().optional(),
  tax: z.number().finite().nullable().optional(),
  category: z.string().trim().nullable().optional(),
  line_items: z.array(lineItemSchema).optional().default([]),
  confidence: z
    .object({
      merchant: z.number().min(0).max(1).nullable().optional(),
      date: z.number().min(0).max(1).nullable().optional(),
      total: z.number().min(0).max(1).nullable().optional(),
      currency: z.number().min(0).max(1).nullable().optional(),
      tax: z.number().min(0).max(1).nullable().optional(),
      category: z.number().min(0).max(1).nullable().optional(),
    })
    .optional()
    .default({}),
  is_readable_receipt: z.boolean().optional().default(true),
  unreadable_reason: z.string().trim().nullable().optional(),
});

export interface ExtractedLineItem {
  description: string;
  quantity: number | null;
  unit_price: number | null;
  amount: number | null;
}

export interface ExtractedReceiptResult {
  merchant: string | null;
  date: string | null;
  total: number | null;
  currency: string | null;
  tax: number | null;
  category: string | null;
  line_items: ExtractedLineItem[];
  confidence: ConfidenceScores;
  is_readable_receipt: boolean;
  unreadable_reason: string | null;
  raw_json: unknown;
}

function normalizeIsoDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return raw;
}

function normalizeCurrency(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(cleaned) ? cleaned : null;
}

function normalizeCategory(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const matched = EXPENSE_CATEGORIES.find(
    (c) => c.toLowerCase() === raw.trim().toLowerCase()
  );
  return matched ?? "Others";
}

function clampConfidence(
  val: number | null | undefined,
  fieldPresent: boolean
): number | null {
  if (!fieldPresent || val === null || val === undefined || Number.isNaN(val)) {
    return fieldPresent ? null : 0;
  }
  return Math.max(0, Math.min(1, Math.round(val * 100) / 100));
}

export function getGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
}

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY;
  return Boolean(key && key.trim().length > 10);
}

function isTransientGeminiError(error: unknown): boolean {
  const err = error as { status?: number; code?: number; message?: string } | null;
  const status = err?.status ?? err?.code;
  if (status === 429 || status === 503 || status === 500 || status === 504) {
    return true;
  }
  const msg = String(err?.message ?? error ?? "");
  return /503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded|timeout/i.test(
    msg
  );
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

export async function extractReceiptWithGemini(params: {
  buffer: Buffer;
  mimeType: string;
  ocrText?: string;
}): Promise<ExtractedReceiptResult> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim().length <= 10) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Add it to .env.local to enable AI receipt extraction."
    );
  }

  const ai = new GoogleGenAI({ apiKey });

  const systemInstruction = [
    "You are an expert financial receipt extraction engine.",
    "Extract factual receipt information strictly from the provided document and optional OCR text.",
    "CRITICAL RULES:",
    "1. NEVER fabricate, guess, or extrapolate missing values. If a field is missing, obscured, cropped, or illegible, return null for that field.",
    "2. Confidence scores (0.0 to 1.0) must reflect actual visual and OCR legibility for each field. If a field is null, set its confidence to 0.0.",
    "3. Return dates strictly in YYYY-MM-DD format or null.",
    "4. Return currency as a 3-letter ISO 4217 code (e.g. USD, INR, EUR, GBP, JPY) ONLY if clearly identifiable from symbols, text, or merchant locale; otherwise null.",
    `5. Category must be one of: ${EXPENSE_CATEGORIES.join(", ")} (or null if document is unreadable).`,
    "6. If the uploaded image/PDF is not a receipt/invoice or is completely unreadable, set is_readable_receipt=false, explain briefly in unreadable_reason, and keep financial fields null.",
  ].join("\n");

  const ocrHint = params.ocrText?.trim()
    ? `\n\nSupplemental OCR text extracted locally:\n"""\n${params.ocrText.slice(0, 6000)}\n"""`
    : "";

  const maxAttempts = 3;
  let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null =
    null;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      response = await ai.models.generateContent({
        model: getGeminiModel(),
        contents: [
          {
            role: "user",
            parts: [
              {
                inlineData: {
                  mimeType: params.mimeType,
                  data: params.buffer.toString("base64"),
                },
              },
              {
                text: `Extract structured receipt fields and line items from this document.${ocrHint}`,
              },
            ],
          },
        ],
        config: {
          systemInstruction,
          temperature: 0.1,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              merchant: { type: Type.STRING, nullable: true },
              date: { type: Type.STRING, nullable: true },
              total: { type: Type.NUMBER, nullable: true },
              currency: { type: Type.STRING, nullable: true },
              tax: { type: Type.NUMBER, nullable: true },
              category: { type: Type.STRING, nullable: true },
              line_items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    description: { type: Type.STRING },
                    quantity: { type: Type.NUMBER, nullable: true },
                    unit_price: { type: Type.NUMBER, nullable: true },
                    amount: { type: Type.NUMBER, nullable: true },
                  },
                  required: ["description"],
                },
              },
              confidence: {
                type: Type.OBJECT,
                properties: {
                  merchant: { type: Type.NUMBER, nullable: true },
                  date: { type: Type.NUMBER, nullable: true },
                  total: { type: Type.NUMBER, nullable: true },
                  currency: { type: Type.NUMBER, nullable: true },
                  tax: { type: Type.NUMBER, nullable: true },
                  category: { type: Type.NUMBER, nullable: true },
                },
              },
              is_readable_receipt: { type: Type.BOOLEAN },
              unreadable_reason: { type: Type.STRING, nullable: true },
            },
            required: [
              "merchant",
              "date",
              "total",
              "currency",
              "tax",
              "category",
              "line_items",
              "confidence",
              "is_readable_receipt",
            ],
          },
        },
      });
      break;
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts && isTransientGeminiError(err)) {
        const delayMs = attempt * 1200 + Math.floor(Math.random() * 400);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      throw err;
    }
  }

  if (!response) {
    throw lastError instanceof Error
      ? lastError
      : new Error("Gemini request failed.");
  }

  const rawText = response.text;
  if (!rawText) {
    throw new Error("Gemini returned an empty response.");
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stripJsonFences(rawText));
  } catch {
    throw new Error("Gemini response was not valid JSON.");
  }

  const validated = rawGeminiReceiptSchema.parse(parsedJson);

  const merchant = validated.merchant || null;
  const date = normalizeIsoDate(validated.date);
  const total =
    validated.total !== null && validated.total !== undefined
      ? Math.round(validated.total * 100) / 100
      : null;
  const currency = normalizeCurrency(validated.currency);
  const tax =
    validated.tax !== null && validated.tax !== undefined
      ? Math.round(validated.tax * 100) / 100
      : null;
  const category = normalizeCategory(validated.category);

  const line_items: ExtractedLineItem[] = validated.line_items
    .filter((item) => item.description.trim().length > 0)
    .map((item) => ({
    description: item.description,
    quantity: item.quantity ?? null,
    unit_price:
      item.unit_price !== null && item.unit_price !== undefined
        ? Math.round(item.unit_price * 100) / 100
        : null,
    amount:
      item.amount !== null && item.amount !== undefined
        ? Math.round(item.amount * 100) / 100
        : null,
  }));

  const confidence: ConfidenceScores = {
    merchant: clampConfidence(validated.confidence.merchant, Boolean(merchant)),
    date: clampConfidence(validated.confidence.date, Boolean(date)),
    total: clampConfidence(validated.confidence.total, total !== null),
    currency: clampConfidence(validated.confidence.currency, Boolean(currency)),
    tax: clampConfidence(validated.confidence.tax, tax !== null),
    category: clampConfidence(validated.confidence.category, Boolean(category)),
  };

  return {
    merchant,
    date,
    total,
    currency,
    tax,
    category,
    line_items,
    confidence,
    is_readable_receipt: validated.is_readable_receipt,
    unreadable_reason: validated.unreadable_reason || null,
    raw_json: parsedJson,
  };
}
