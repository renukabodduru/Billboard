import "./ts-alias-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { detectReceiptMimeType } = await import(
  "../src/lib/receipts/file-validation.ts"
);
const {
  validateReceiptData,
  mergeWarningResolutions,
  computeReviewStatus,
  isValidIsoCurrency,
} = await import("../src/lib/receipts/validation.ts");
const { evaluatePolicyAgainstData } = await import(
  "../src/lib/policies/evaluator.ts"
);
const {
  computeEqualShares,
  validateCustomShares,
  validatePayerContributions,
  computeGroupBalancesAndSettlements,
} = await import("../src/lib/splits/settlements.ts");
const { convertReceiptCurrency } = await import("../src/lib/fx/rates.ts");
const { toIsoDateString } = await import("../src/lib/utils.ts");
const { checkRateLimit } = await import("../src/lib/rate-limit.ts");
const {
  escapeCsvCell,
  generateCsvReport,
  generatePdfReport,
} = await import("../src/lib/reports/export.ts");
const { timingSafeSecretEqual } = await import(
  "../src/lib/integrations/security.ts"
);
const {
  extractEmailAddress,
  extractSubmissionTokenFromRecipients,
  parseRawEmlBuffer,
} = await import("../src/lib/integrations/email-parser.ts");
const { fallbackParseQuestion } = await import(
  "../src/lib/chat/spending-assistant.ts"
);

test("1. Magic-byte receipt validation accepts JPG/PNG/WEBP/PDF and rejects disguised payloads", () => {
  assert.equal(
    detectReceiptMimeType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])),
    "image/jpeg"
  );
  assert.equal(
    detectReceiptMimeType(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
    ),
    "image/png"
  );
  assert.equal(
    detectReceiptMimeType(Buffer.from("RIFF\x00\x00\x00\x00WEBP", "latin1")),
    "image/webp"
  );
  assert.equal(
    detectReceiptMimeType(Buffer.from("%PDF-1.7\n1 0 obj")),
    "application/pdf"
  );
  assert.equal(
    detectReceiptMimeType(Buffer.from("<html><script>alert(1)</script></html>")),
    null
  );
  assert.equal(detectReceiptMimeType(Buffer.from("tiny")), null);
});

test("2. Receipt validation detects duplicates, arithmetic mismatches, invalid currency, low confidence, and preserves resolutions", () => {
  assert.equal(isValidIsoCurrency("INR"), true);
  assert.equal(isValidIsoCurrency("XYZ"), false);

  const clean = validateReceiptData({
    merchant_name: "ABC Restaurant",
    transaction_date: "2026-12-10",
    total_amount: 1180,
    original_currency: "INR",
    tax_amount: 180,
    confidence_scores: { merchant: 0.98, date: 0.95, total: 0.99, currency: 1 },
    line_items: [
      { description: "Lunch Thali", quantity: 2, unit_price: 500, amount: 1000 },
    ],
    is_readable_receipt: true,
  });
  assert.equal(clean.length, 0);

  const flagged = validateReceiptData({
    merchant_name: null,
    transaction_date: "2026-12-10",
    total_amount: 500,
    original_currency: "BAD",
    tax_amount: 600,
    confidence_scores: { total: 0.55 },
    line_items: [{ description: "Tea", quantity: 2, unit_price: 50, amount: 120 }],
    is_readable_receipt: true,
    duplicates: { hashMatchId: "r-old", hashMatchName: "old-receipt.png" },
  });

  const codes = flagged.map((w) => w.code);
  assert.ok(codes.includes("DUPLICATE_FILE_HASH"));
  assert.ok(codes.includes("MISSING_MERCHANT"));
  assert.ok(codes.includes("INVALID_CURRENCY"));
  assert.ok(codes.includes("TAX_EXCEEDS_TOTAL"));
  assert.ok(codes.includes("LINE_ITEM_ARITHMETIC"));
  assert.ok(codes.includes("ARITHMETIC_MISMATCH"));
  assert.ok(codes.includes("LOW_CONFIDENCE"));

  const resolvedOnce = flagged.map((w) => ({ ...w, resolved: true, resolved_at: "2026-12-13T00:00:00Z" }));
  const merged = mergeWarningResolutions(flagged, resolvedOnce);
  assert.equal(computeReviewStatus(merged).needsReview, false);
  assert.equal(computeReviewStatus(merged).status, "processed");
});

test("3. Spending policy evaluator checks limits and word-boundary prohibited keywords accurately", () => {
  const mealPolicy = {
    id: "p1",
    name: "Max meal expense",
    rule_type: "category_max_transaction",
    category: "Food & Dining",
    threshold_amount: 500,
    currency: "INR",
    prohibited_keywords: [],
    is_active: true,
  };

  const mealViolation = evaluatePolicyAgainstData({
    policy: mealPolicy,
    receipt: {
      merchant_name: "Bistro",
      category: "Food & Dining",
      notes: null,
      raw_ocr_text: null,
      transaction_date: "2026-12-10",
    },
    lineItems: [],
    receiptAmountInPolicyCurrency: 750,
  });
  assert.ok(mealViolation);
  assert.equal(mealViolation.actual_amount, 750);
  assert.equal(mealViolation.allowed_limit, 500);
  assert.equal(mealViolation.exceeded_amount, 250);

  const alcoholPolicy = {
    id: "p2",
    name: "No alcohol purchases",
    rule_type: "prohibited_keyword",
    category: null,
    threshold_amount: null,
    currency: "INR",
    prohibited_keywords: ["alcohol", "beer", "bar"],
    is_active: true,
  };

  // Word-boundary check: "Barista" must NOT falsely trigger "bar"
  const baristaClean = evaluatePolicyAgainstData({
    policy: alcoholPolicy,
    receipt: {
      merchant_name: "Barista Coffee",
      category: "Food & Dining",
      notes: null,
      raw_ocr_text: "Cappuccino 250",
      transaction_date: "2026-12-10",
    },
    lineItems: [{ description: "Cappuccino" }],
    receiptAmountInPolicyCurrency: 250,
  });
  assert.equal(baristaClean, null);

  const beerViolation = evaluatePolicyAgainstData({
    policy: alcoholPolicy,
    receipt: {
      merchant_name: "Downtown Grill",
      category: "Food & Dining",
      notes: null,
      raw_ocr_text: null,
      transaction_date: "2026-12-10",
    },
    lineItems: [{ description: "Craft Beer Pint" }],
    receiptAmountInPolicyCurrency: 450,
  });
  assert.ok(beerViolation);
  assert.match(beerViolation.violated_condition, /beer/i);
});

test("4. Expense splitting handles penny-exact equal division and 3-person settlement simplification", () => {
  const equal100 = computeEqualShares(100, ["m1", "m2", "m3"]);
  assert.deepEqual(
    equal100.map((s) => s.amount),
    [33.34, 33.33, 33.33]
  );

  const customBad = validateCustomShares(
    100,
    [
      { member_id: "m1", amount: 50 },
      { member_id: "m2", amount: 40 },
    ],
    new Set(["m1", "m2"])
  );
  assert.equal(customBad.valid, false);

  const members = [
    { id: "a", group_id: "g", user_id: null, display_name: "Person A", email: null, role: "owner", created_at: "" },
    { id: "b", group_id: "g", user_id: null, display_name: "Person B", email: null, role: "member", created_at: "" },
    { id: "c", group_id: "g", user_id: null, display_name: "Person C", email: null, role: "member", created_at: "" },
  ];
  const splits = [
    { id: "s1", group_id: "g", receipt_id: null, created_by: "u", paid_by_member_id: "a", description: "Stay", expense_date: "2026-12-10", total_amount: 3000, currency: "INR", split_type: "equal", shares: computeEqualShares(3000, ["a", "b", "c"]), created_at: "" },
    { id: "s2", group_id: "g", receipt_id: null, created_by: "u", paid_by_member_id: "b", description: "Food", expense_date: "2026-12-10", total_amount: 1500, currency: "INR", split_type: "equal", shares: computeEqualShares(1500, ["a", "b", "c"]), created_at: "" },
    { id: "s3", group_id: "g", receipt_id: null, created_by: "u", paid_by_member_id: "c", description: "Travel", expense_date: "2026-12-10", total_amount: 1500, currency: "INR", split_type: "equal", shares: computeEqualShares(1500, ["a", "b", "c"]), created_at: "" },
  ];

  const ledger = computeGroupBalancesAndSettlements({
    currency: "INR",
    members,
    splits,
    recordedSettlements: [],
  });

  assert.equal(ledger.totalGroupSpend, 6000);
  assert.equal(ledger.memberBalances.find((m) => m.memberId === "a")?.netBalance, 1000);
  assert.equal(ledger.memberBalances.find((m) => m.memberId === "b")?.netBalance, -500);
  assert.equal(ledger.memberBalances.find((m) => m.memberId === "c")?.netBalance, -500);
  assert.equal(ledger.suggestedSettlements.length, 2);
});

test("5. CSV formula-injection escaping and PDF generation produce valid outputs", () => {
  assert.equal(escapeCsvCell("=CMD('calc')"), "'=CMD('calc')");
  assert.equal(escapeCsvCell("Cafe, Inc."), '"Cafe, Inc."');

  const dataset = {
    summary: {
      reportingCurrency: "USD",
      totalReceipts: 1,
      totalConverted: 14.16,
      totalTaxConverted: 2.16,
      receiptsWithWarnings: 0,
    },
    rows: [
      {
        id: "r1",
        merchant_name: "ABC Restaurant",
        transaction_date: "2026-12-10",
        total_amount: 1180,
        original_currency: "INR",
        exchange_rate: 0.012,
        exchange_rate_date: "2026-12-10",
        is_fallback_rate: false,
        rate_source: "frankfurter",
        converted_amount: 14.16,
        reporting_currency: "USD",
        tax_amount: 180,
        category: "Food & Dining",
        status: "processed",
        file_name: "synthetic-receipt.png",
        validation_warnings: [],
        open_policy_violations: 0,
      },
    ],
  };

  const csv = generateCsvReport(dataset);
  assert.ok(csv.includes("ABC Restaurant,2026-12-10,1180.00,INR,0.012000"));

  const pdfBytes = generatePdfReport({
    dataset,
    userEmail: "demo@ledgerlens.test",
    filters: {},
  });
  assert.equal(Buffer.from(pdfBytes.slice(0, 4)).toString("ascii"), "%PDF");
});

test("6. Inbound email parser, token extraction, and timing-safe secret comparison", async () => {
  assert.equal(timingSafeSecretEqual("secret-123", "secret-123"), true);
  assert.equal(timingSafeSecretEqual("secret-123", "secret-999"), false);
  assert.equal(
    extractEmailAddress("Alice <alice@example.com>"),
    "alice@example.com"
  );
  assert.equal(
    extractSubmissionTokenFromRecipients([
      "receipts+0123456789abcdef0123456789abcdef@ledgerlens.app",
    ]),
    "0123456789abcdef0123456789abcdef"
  );

  const syntheticPngBase64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const rawEml = [
    "From: Alice <alice@example.com>",
    "To: receipts+0123456789abcdef0123456789abcdef@ledgerlens.app",
    "Subject: Synthetic Cafe Receipt",
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="BOUNDARY123"',
    "",
    "--BOUNDARY123",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Attached is my synthetic receipt.",
    "--BOUNDARY123",
    "Content-Type: image/png; name=synthetic.png",
    "Content-Transfer-Encoding: base64",
    "Content-Disposition: attachment; filename=synthetic.png",
    "",
    syntheticPngBase64,
    "--BOUNDARY123--",
  ].join("\r\n");

  const parsed = await parseRawEmlBuffer(rawEml);
  assert.equal(parsed.fromAddress, "alice@example.com");
  assert.equal(parsed.subject, "Synthetic Cafe Receipt");
  assert.equal(parsed.attachments.length, 1);
  assert.equal(detectReceiptMimeType(parsed.attachments[0].buffer), "image/png");
});

test("7. Spending assistant deterministic query planner handles all prompt example queries", () => {
  const q1 = fallbackParseQuestion("How much did I spend on food in December?", "2026-12-13");
  assert.equal(q1.intent, "category_spend");
  assert.equal(q1.category, "Food & Dining");
  assert.equal(q1.month1, "2026-12");

  const q2 = fallbackParseQuestion("What was my total travel expenditure this month?", "2026-12-13");
  assert.equal(q2.intent, "category_spend");
  assert.equal(q2.category, "Travel");
  assert.equal(q2.month1, "2026-12");

  const q3 = fallbackParseQuestion("Which merchant received the most money?", "2026-12-13");
  assert.equal(q3.intent, "merchant_ranking");

  const q4 = fallbackParseQuestion("Compare my spending between November and December.", "2026-12-13");
  assert.equal(q4.intent, "period_comparison");
  assert.equal(q4.month1, "2026-11");
  assert.equal(q4.month2, "2026-12");

  const q5 = fallbackParseQuestion("How much did I spend in foreign currencies?", "2026-12-13");
  assert.equal(q5.intent, "foreign_currency_spend");

  const q6 = fallbackParseQuestion("Show my five largest transactions.", "2026-12-13");
  assert.equal(q6.intent, "largest_transactions");
  assert.equal(q6.limit, 5);
});

test("8. Historical currency conversion validates inputs, identity FX, and handles API/weekend fallbacks", async () => {
  const missingTotal = await convertReceiptCurrency({
    totalAmount: null,
    originalCurrency: "USD",
    transactionDate: "2025-12-06",
    reportingCurrency: "INR",
  });
  assert.equal(missingTotal.convertedAmount, null);
  assert.equal(missingTotal.exchangeRate, null);

  const invalidCcy = await convertReceiptCurrency({
    totalAmount: 100,
    originalCurrency: "ZZZ",
    transactionDate: "2025-12-06",
    reportingCurrency: "USD",
  });
  assert.equal(invalidCcy.convertedAmount, null);
  assert.match(invalidCcy.fallbackReason ?? "", /Invalid currency/i);

  const sameCcy = await convertReceiptCurrency({
    totalAmount: 425.5,
    originalCurrency: "INR",
    transactionDate: "2025-12-06",
    reportingCurrency: "INR",
  });
  assert.equal(sameCcy.exchangeRate, 1);
  assert.equal(sameCcy.convertedAmount, 425.5);
  assert.equal(sameCcy.isFallbackRate, false);

  // Mock fetch for weekend fallback & total API outage in isolated unit test
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (String(url).includes("api.frankfurter.app")) {
        return new Response(
          JSON.stringify({
            amount: 1,
            base: "EUR",
            date: "2025-12-05",
            rates: { INR: 90.5 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("", { status: 503 });
    };

    const weekendQuote = await convertReceiptCurrency({
      totalAmount: 10,
      originalCurrency: "EUR",
      transactionDate: "2025-12-06",
      reportingCurrency: "INR",
    });
    assert.equal(weekendQuote.exchangeRate, 90.5);
    assert.equal(weekendQuote.convertedAmount, 905);
    assert.equal(weekendQuote.exchangeRateDate, "2025-12-05");
    assert.equal(weekendQuote.isFallbackRate, true);

    globalThis.fetch = async () => new Response("", { status: 503 });
    const outageQuote = await convertReceiptCurrency({
      totalAmount: 10,
      originalCurrency: "GBP",
      transactionDate: "2025-12-06",
      reportingCurrency: "INR",
    });
    assert.equal(outageQuote.convertedAmount, null);
    assert.equal(outageQuote.rateSource, "unavailable");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("9. Multi-payer expense splitting enforces contribution sums and zero-sum balance invariant", () => {
  const members = [
    { id: "a", group_id: "g", user_id: null, display_name: "Person A", email: null, role: "owner", created_at: "" },
    { id: "b", group_id: "g", user_id: null, display_name: "Person B", email: null, role: "member", created_at: "" },
    { id: "c", group_id: "g", user_id: null, display_name: "Person C", email: null, role: "member", created_at: "" },
  ];

  const badPayers = validatePayerContributions(
    6000,
    [
      { member_id: "a", amount: 3000 },
      { member_id: "b", amount: 1000 },
    ],
    new Set(["a", "b", "c"])
  );
  assert.equal(badPayers.valid, false);

  const validPayers = validatePayerContributions(
    6000,
    [
      { member_id: "a", amount: 3000 },
      { member_id: "b", amount: 1500 },
      { member_id: "c", amount: 1500 },
    ],
    new Set(["a", "b", "c"])
  );
  assert.equal(validPayers.valid, true);

  const ledger = computeGroupBalancesAndSettlements({
    currency: "INR",
    members,
    splits: [
      {
        id: "s-multi",
        group_id: "g",
        receipt_id: null,
        created_by: "u",
        paid_by_member_id: "a",
        payers: validPayers.normalized,
        description: "Group Dinner",
        expense_date: "2026-12-10",
        total_amount: 6000,
        currency: "INR",
        split_type: "equal",
        shares: computeEqualShares(6000, ["a", "b", "c"]),
        created_at: "",
      },
    ],
    recordedSettlements: [
      {
        id: "set-1",
        group_id: "g",
        from_member_id: "b",
        to_member_id: "a",
        amount: 500,
        currency: "INR",
        status: "recorded",
        settled_at: "2026-12-11T00:00:00Z",
        created_at: "",
      },
    ],
  });

  // Zero-sum invariant across all member balances
  const balanceSum = ledger.memberBalances.reduce((s, m) => s + m.netBalance, 0);
  assert.equal(Math.round(balanceSum * 100), 0);
  assert.equal(ledger.memberBalances.find((m) => m.memberId === "a")?.netBalance, 500);
  assert.equal(ledger.memberBalances.find((m) => m.memberId === "b")?.netBalance, 0);
  assert.equal(ledger.memberBalances.find((m) => m.memberId === "c")?.netBalance, -500);
  assert.equal(ledger.suggestedSettlements.length, 1);
  assert.equal(ledger.suggestedSettlements[0].fromMemberId, "c");
  assert.equal(ledger.suggestedSettlements[0].toMemberId, "a");
  assert.equal(ledger.suggestedSettlements[0].amount, 500);
});

test("10. Date normalization helper prevents pg Date.toString() corruption", () => {
  assert.equal(toIsoDateString(new Date(2026, 11, 5)), "2026-12-05");
  assert.equal(toIsoDateString("2026-12-05T14:22:10Z"), "2026-12-05");
  assert.equal(toIsoDateString("2026-12-05"), "2026-12-05");
  assert.equal(toIsoDateString(""), null);
  assert.equal(toIsoDateString(null), null);
});

test("11. Auth rate limiter enforces sliding window bounds cleanly", () => {
  const key = `test-rl-${Date.now()}`;
  assert.equal(checkRateLimit({ key, limit: 2, windowMs: 60_000 }).allowed, true);
  assert.equal(checkRateLimit({ key, limit: 2, windowMs: 60_000 }).allowed, true);
  const blocked = checkRateLimit({ key, limit: 2, windowMs: 60_000 });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 1);
});

test("12. CSV & PDF exports keep missing values empty and avoid throwing on null fields", () => {
  const dataset = {
    summary: {
      reportingCurrency: "USD",
      totalReceipts: 1,
      totalConverted: 0,
      totalTaxConverted: 0,
      receiptsWithWarnings: 1,
    },
    rows: [
      {
        id: "r-null",
        merchant_name: null,
        transaction_date: null,
        total_amount: null,
        original_currency: null,
        exchange_rate: null,
        exchange_rate_date: null,
        is_fallback_rate: false,
        rate_source: null,
        converted_amount: null,
        reporting_currency: "USD",
        tax_amount: null,
        category: null,
        status: "needs_review",
        file_name: "blurry.png",
        is_duplicate_of: null,
        validation_warnings: [
          {
            id: "MISSING_TOTAL",
            code: "MISSING_TOTAL",
            severity: "warning",
            message: "Total missing",
          },
        ],
        open_policy_violations: 0,
      },
    ],
  };

  const csv = generateCsvReport(dataset);
  assert.ok(csv.includes(",,,,,,No,,USD,,,MISSING_TOTAL: Total missing,needs_review,blurry.png"));

  const pdfBytes = generatePdfReport({
    dataset,
    userEmail: "qa@example.com",
    filters: {},
  });
  assert.equal(Buffer.from(pdfBytes.slice(0, 4)).toString("ascii"), "%PDF");
});
