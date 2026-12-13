# LedgerLens System Architecture

## 1. Architectural Principles & Guardrails

1. **Strict Separation of AI & Deterministic Math:**
   - Gemini is used solely for receipt parsing (returning structured JSON with per-field confidence scores and `null` for unreadable values) and natural-language query translation/summarization.
   - All arithmetic checks, FX conversions, policy evaluations, analytics aggregations, and settlement calculations run deterministically in backend TypeScript/PostgreSQL.
2. **User Isolation by Default:**
   - Every user-owned query executes via `withUserDb(userId, ...)` (setting PostgreSQL `app.current_user_id` for RLS) AND explicit `WHERE user_id = $1` parameterized predicates.
   - Uploaded receipt files are stored outside `public/` in `storage/receipts/{userId}/{receiptId}/` and streamed only after verifying ownership.
3. **Auditability & Transparency:**
   - Original extracted values, raw OCR/AI JSON payloads, historical FX rate source/date/fallback flags, and manual corrections are explicitly preserved.

## 2. Directory Structure

```text
neon/
  migrations/
    001_initial_schema.sql    # 13-table schema (users, resets, 11 domain tables) & RLS
scripts/
  migrate.mjs                 # Applies neon/migrations/*.sql using DATABASE_URL
src/
  app/
    (auth)/
      login/page.tsx
      signup/page.tsx
      forgot-password/page.tsx
      reset-password/page.tsx
    (app)/
      layout.tsx              # Server session check + AppShell
      dashboard/page.tsx      # Stage 1 live Neon PostgreSQL KPI overview
      settings/page.tsx       # Profile, reporting currency & budget preferences
      receipts/page.tsx       # Stage 2 multi-file upload, search & history
      receipts/[id]/page.tsx  # Stage 2 receipt preview, line items, logs & JSON
      analytics/page.tsx      # Stage 5 Recharts expense analytics & filters
      chat/page.tsx           # Stage 5 SQL-grounded spending assistant
      policies/page.tsx       # Stage 6 spending policy rules & violation audit
      splits/page.tsx         # Stage 8 group expense splitting & settlements
      reports/page.tsx        # Stage 9 filtered CSV & PDF report exports
    api/
      health/route.ts
      analytics/route.ts      # GET filtered PostgreSQL expense aggregations
      chat/route.ts           # POST SQL-grounded spending Q&A with citations
      policies/
        route.ts              # GET rules & violations, POST new rule
        [id]/route.ts         # PATCH toggle/update rule, DELETE rule
        evaluate/route.ts     # POST re-evaluate all receipts
        violations/[id]/route.ts # PATCH acknowledge/dismiss/reopen violation
      integrations/
        email/route.ts        # POST verify/disable/rotate email token
        email/ingest-eml/route.ts # POST authenticated .eml receipt extraction
        telegram/route.ts     # POST generate 10m link code, DELETE unlink
      webhooks/
        email/route.ts        # POST verified inbound email webhook
        telegram/route.ts     # POST verified Telegram Bot webhook
      splits/
        groups/route.ts       # GET / POST expense groups
        groups/[id]/route.ts  # GET group ledger & settlements, DELETE group
        groups/[id]/members/route.ts # POST / DELETE participants
        groups/[id]/expenses/route.ts # POST / DELETE equal or custom splits
        groups/[id]/settlements/route.ts # POST record obligation settlement
      reports/
        route.ts              # GET filtered report JSON preview
        export/route.ts       # GET downloadable CSV & PDF expense reports
      auth/
        signup/route.ts
        login/route.ts
        signout/route.ts
        forgot-password/route.ts
        reset-password/route.ts
      profile/route.ts        # GET / PATCH authenticated profile
      receipts/
        route.ts              # GET list/filter, POST multi-file upload + extraction
        reconvert/route.ts    # POST bulk FX reconversion to preferred currency
        [id]/route.ts         # GET detail, PATCH manual edits/warnings/FX, DELETE
        [id]/file/route.ts    # GET authenticated private file stream
        [id]/reprocess/route.ts # POST retry OCR + Gemini extraction
  components/
    auth/
    brand/logo.tsx
    layout/app-shell.tsx
    policies/
    receipts/
    reports/
    settings/settings-form.tsx
    splits/
    ui/                       # shadcn/ui design system primitives
  lib/
    analytics/
      queries.ts              # Filtered category, weekly, monthly, currency SQL aggregations
    auth.ts                   # Server session & user loader
    chat/
      spending-assistant.ts   # SQL-grounded Q&A planner & executor
    db.ts                     # Neon pg Pool + withTransaction + withUserDb (RLS)
    env.ts
    fx/
      rates.ts                # Frankfurter historical FX client, cache & fallbacks
      reconvert.ts            # Bulk user receipt currency reconversion helper
    integrations/
      email-parser.ts         # mailparser RFC 2822 attachment extraction
      security.ts             # timingSafeEqual webhook validation
    policies/
      evaluator.ts            # Deterministic spending policy evaluator
    receipts/
      duplicates.ts           # File-hash & merchant/date/total duplicate detection
      file-validation.ts      # Magic-byte & size checks
      ingest.ts               # Shared web/email/telegram ingestion pipeline
      ocr.ts                  # unpdf + tesseract.js extraction
      gemini-extract.ts       # @google/genai structured JSON schema
      pipeline.ts             # Orchestration & processing_logs
      queries.ts              # Row normalization helpers
      validation.ts           # Arithmetic, currency, confidence & warning rules
    reports/
      export.ts               # Programmatic CSV & jsPDF report generators
    splits/
      queries.ts              # Group ledger queries
      settlements.ts          # Cent-exact splits & minimal settlement graph
    session-token.ts          # Edge/Proxy-safe jose JWT signing & verification
    storage.ts                # Private receipt file storage helper
    utils.ts
  proxy.ts                    # Session verification + protected route guard
  types/database.ts           # Strict TypeScript domain interfaces
```
