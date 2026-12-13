# LedgerLens — AI-Powered Receipt Intelligence & Expense Management SaaS

LedgerLens is a production-oriented SaaS platform for automated receipt extraction, historical multi-currency conversion, deterministic validation, spending policy enforcement, expense splitting, grounded AI spending analytics, and audit-ready CSV/PDF reporting.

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

