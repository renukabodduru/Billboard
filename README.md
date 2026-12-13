# LedgerLens — AI-Powered Receipt Intelligence & Expense Management SaaS

LedgerLens is a production-oriented SaaS platform for automated receipt extraction, historical multi-currency conversion, deterministic validation, spending policy enforcement, expense splitting, grounded AI spending analytics, and audit-ready CSV/PDF reporting.


## **Tech Stack**

- **Frontend:** Next.js, React, TypeScript, Tailwind CSS – used to build the website and its user interface.
- **Backend:** Next.js – handles user requests and application logic.
- **Database:** Neon PostgreSQL – stores user accounts and application data.
- **Authentication:** bcryptjs and jose – used for password security and user login sessions.
- **AI & OCR:** Google Gemini API and Tesseract.js – used to extract and process information from receipts.
- **PDF & Email Processing:** unpdf and mailparser – used to read PDF documents and email content.
- **Currency Conversion:** Frankfurter API – used to convert currencies.
- **Exports:** jsPDF and CSV – used to download reports and data.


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

<<<<<<< HEAD
=======
## Deployment Checklist

- Provision Neon production branch & apply `neon/migrations/001_initial_schema.sql`.
- Set `NODE_ENV=production`, `NEXT_PUBLIC_APP_URL`, `DATABASE_URL`, `AUTH_SECRET` (32+ random bytes), `GEMINI_API_KEY`, and integration secrets in your hosting provider (e.g. Vercel / Node container).
- Note on file storage: local filesystem storage (`storage/receipts/`) works on persistent Node/VM/Docker volumes; for multi-instance ephemeral serverless hosting, swap `src/lib/storage.ts` to an S3/R2/Neon Object Storage adapter.
- Configure Telegram webhook (`https://<domain>/api/webhooks/telegram`) with `secret_token = TELEGRAM_WEBHOOK_SECRET`, and inbound email webhook (`https://<domain>/api/webhooks/email`) with `x-webhook-secret = INBOUND_EMAIL_WEBHOOK_SECRET`.
>>>>>>> 58a64af (commit)
