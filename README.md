<<<<<<< HEAD
# LedgerLens — AI-Powered Receipt Intelligence & Expense Management SaaS

LedgerLens is a production-oriented SaaS platform for automated receipt extraction, historical multi-currency conversion, deterministic validation, spending policy enforcement, expense splitting, grounded AI spending analytics, and audit-ready CSV/PDF reporting.

## Completed Stages (1–10)

1. **Stage 1 — Foundation, Auth & Database:** Pastel minimal design system (`shadcn/ui` + Tailwind CSS v4), Neon PostgreSQL schema (13 tables + RLS), HTTP-only HS256 JWT authentication (signup, login, logout, password reset, route proxy), landing page, dashboard, and profile/currency preferences.
2. **Stage 2 — Receipt Upload, Storage, OCR & Gemini Extraction:** Multi-file drag-and-drop upload (`JPG`, `JPEG`, `PNG`, `WEBP`, `PDF`) with magic-byte validation, SHA-256 hashing, private user-isolated file storage & streaming (`/api/receipts/[id]/file`), `unpdf` + `tesseract.js` OCR, Gemini structured JSON extraction (`@google/genai`), search/filter history, retry, and detail viewer.
3. **Stage 3 — Validation, Duplicates & Manual Corrections:** Deterministic checks for duplicate file hashes, matching transactions, unreadable documents, missing/invalid fields, future dates, low-confidence scores, and line-item/tax/total arithmetic mismatches; warning resolution; and audited inline corrections (`PATCH /api/receipts/[id]`).
4. **Stage 4 — Historical Currency Conversion:** Frankfurter historical FX API integration with PostgreSQL `exchange_rates` caching, weekend/holiday/missing-date/non-ECB fallback tracking, and automatic reconversion when preferred reporting currency changes.
5. **Stage 5 — Analytics Dashboard & Spending Assistant:** Interactive Recharts analytics (`/analytics`, `GET /api/analytics`) with date/category/merchant/currency filters, plus SQL-grounded Spending Intelligence Assistant (`/chat`, `POST /api/chat`) citing supporting receipts.
6. **Stage 6 — Spending Policies:** Deterministic rule engine (`/policies`, `src/lib/policies/evaluator.ts`) for per-receipt caps, category limits, weekly/monthly budgets, and word-boundary prohibited keywords, surfacing violations on `/dashboard`, `/receipts/[id]`, and `/policies`.
7. **Stage 7 — Email & Telegram Receipt Submission:** Verified inbound email webhook (`/api/webhooks/email`, `.eml` parsing via `mailparser`, tokenized recipient + verified sender matching, plus authenticated `.eml` upload) and Telegram Bot webhook (`/api/webhooks/telegram` with secret-token check and 10-minute `/link` verification codes).
8. **Stage 8 — Expense Splitting:** Group management (`/splits`), participant ledger, receipt assignment, cent-accurate equal/custom splits, net balances, and minimal-transfer simplified settlements (obligation tracking only).
9. **Stage 9 — CSV & PDF Reports:** Filterable report preview (`/reports`) and programmatic CSV (with formula-injection escaping) & PDF (`jspdf` + `jspdf-autotable`) exports (`/api/reports/export`).
10. **Stage 10 — Testing, Security Hardening & Deployment Prep:** Automated unit test suite (`npm test`), HTTP security headers (`X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`), storage path-traversal & Turbopack tracing hardening, and end-to-end route/build verification.

## Tech Stack

- **Frontend:** Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4, `shadcn/ui`, Recharts, Lucide Icons
- **Backend:** Next.js Route Handlers & Server Components (`src/app/api/**`)
- **Database:** Neon Serverless PostgreSQL (`pg` + parameterized queries + PostgreSQL RLS)
- **Auth & Security:** `bcryptjs`, `jose` HS256 HTTP-only cookies, SHA-256 password reset tokens, timing-safe webhook secret verification
- **AI & Parsing:** `@google/genai` (structured JSON), `tesseract.js`, `unpdf`, `mailparser`
- **FX & Exports:** Frankfurter Historical FX API, `jspdf` + `jspdf-autotable`, RFC 4180 CSV generator

## Local Setup & Commands

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure `.env.local`** (copy from [`.env.example`](.env.example)):
   - Required: `DATABASE_URL`, `AUTH_SECRET`, `NEXT_PUBLIC_APP_URL`
   - AI Extraction: `GEMINI_API_KEY`
   - Optional Integrations: `RESEND_API_KEY`, `INBOUND_EMAIL_WEBHOOK_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`

3. **Apply Neon migrations:**
   ```bash
   npm run db:migrate
   ```

4. **Run verification commands:**
   ```bash
   npm test
   npx tsc --noEmit
   npm run lint
   npm run build
   ```

5. **Run locally:**
   ```bash
   npm run dev
   ```

## Deployment Checklist

- Provision Neon production branch & apply `neon/migrations/001_initial_schema.sql`.
- Set `NODE_ENV=production`, `NEXT_PUBLIC_APP_URL`, `DATABASE_URL`, `AUTH_SECRET` (32+ random bytes), `GEMINI_API_KEY`, and integration secrets in your hosting provider (e.g. Vercel / Node container).
- Note on file storage: local filesystem storage (`storage/receipts/`) works on persistent Node/VM/Docker volumes; for multi-instance ephemeral serverless hosting, swap `src/lib/storage.ts` to an S3/R2/Neon Object Storage adapter.
- Configure Telegram webhook (`https://<domain>/api/webhooks/telegram`) with `secret_token = TELEGRAM_WEBHOOK_SECRET`, and inbound email webhook (`https://<domain>/api/webhooks/email`) with `x-webhook-secret = INBOUND_EMAIL_WEBHOOK_SECRET`.
=======
# Billboard
>>>>>>> b53015b00903e3f6804b8d09ec65ee14a0c31c68
