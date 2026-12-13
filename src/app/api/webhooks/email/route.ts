import { NextResponse } from "next/server";
import { z } from "zod";
import { queryOne } from "@/lib/db";
import { isDatabaseConfigured } from "@/lib/env";
import {
  extractEmailAddress,
  extractSubmissionTokenFromRecipients,
  parseRawEmlBuffer,
  type ParsedInboundAttachment,
} from "@/lib/integrations/email-parser";
import {
  extractBearerOrHeaderSecret,
  timingSafeSecretEqual,
} from "@/lib/integrations/security";
import {
  ingestReceiptBuffer,
  type IngestReceiptOutcome,
} from "@/lib/receipts/ingest";

const jsonInboundSchema = z.object({
  to: z.union([z.string(), z.array(z.string())]).optional(),
  from: z.string().optional(),
  subject: z.string().optional(),
  submission_token: z.string().optional(),
  raw_eml: z.string().optional(),
  attachments: z
    .array(
      z.object({
        filename: z.string().min(1),
        contentType: z.string().optional(),
        contentBase64: z.string().min(1),
      })
    )
    .optional(),
});

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "Database is not configured" },
      { status: 503 }
    );
  }

  const expectedSecret = process.env.INBOUND_EMAIL_WEBHOOK_SECRET;
  if (!expectedSecret) {
    return NextResponse.json(
      { error: "INBOUND_EMAIL_WEBHOOK_SECRET is not configured" },
      { status: 503 }
    );
  }

  const providedSecret = extractBearerOrHeaderSecret(request);
  if (!timingSafeSecretEqual(providedSecret, expectedSecret)) {
    return NextResponse.json({ error: "Unauthorized webhook" }, { status: 401 });
  }

  let token: string | null = null;
  let senderEmail: string | null = null;
  let subject: string | null = null;
  let attachments: ParsedInboundAttachment[] = [];

  const contentType = request.headers.get("content-type") || "";

  if (contentType.includes("application/json")) {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const parsed = jsonInboundSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid payload" },
        { status: 400 }
      );
    }

    if (parsed.data.raw_eml) {
      const eml = await parseRawEmlBuffer(parsed.data.raw_eml);
      senderEmail = eml.fromAddress ?? extractEmailAddress(parsed.data.from);
      subject = eml.subject ?? parsed.data.subject ?? null;
      token =
        parsed.data.submission_token?.toLowerCase() ??
        extractSubmissionTokenFromRecipients(eml.toAddresses);
      attachments = eml.attachments;
    } else {
      const recipients = Array.isArray(parsed.data.to)
        ? parsed.data.to
        : parsed.data.to
          ? [parsed.data.to]
          : [];
      token =
        parsed.data.submission_token?.toLowerCase() ??
        extractSubmissionTokenFromRecipients(recipients);
      senderEmail = extractEmailAddress(parsed.data.from);
      subject = parsed.data.subject ?? null;
      attachments = (parsed.data.attachments ?? []).map((att) => ({
        fileName: att.filename,
        contentType: att.contentType || "application/octet-stream",
        buffer: Buffer.from(att.contentBase64, "base64"),
      }));
    }
  } else {
    const rawBuffer = Buffer.from(await request.arrayBuffer());
    const eml = await parseRawEmlBuffer(rawBuffer);
    senderEmail = eml.fromAddress;
    subject = eml.subject;
    token = extractSubmissionTokenFromRecipients(eml.toAddresses);
    attachments = eml.attachments;
  }

  if (!token) {
    return NextResponse.json(
      { error: "Missing verified submission token in recipient address." },
      { status: 400 }
    );
  }

  // Strictly match BOTH verified submission token AND verified account sender email
  const profile = await queryOne<{
    id: string;
    email: string | null;
    preferred_currency: string;
    email_submission_verified: boolean;
  }>(
    `select id, email, preferred_currency, email_submission_verified
     from public.profiles
     where email_submission_token = $1`,
    [token]
  );

  if (!profile || !profile.email_submission_verified) {
    return NextResponse.json(
      { error: "Inbound email channel is not verified for this token." },
      { status: 403 }
    );
  }

  if (
    !profile.email ||
    !senderEmail ||
    profile.email.toLowerCase() !== senderEmail.toLowerCase()
  ) {
    return NextResponse.json(
      {
        error:
          "Sender email does not match the verified account owner. Unverified senders are rejected.",
      },
      { status: 403 }
    );
  }

  if (attachments.length === 0) {
    return NextResponse.json(
      { error: "No receipt attachments found in inbound email." },
      { status: 400 }
    );
  }

  const results: IngestReceiptOutcome[] = [];
  for (const att of attachments) {
    const outcome = await ingestReceiptBuffer({
      userId: profile.id,
      fileName: att.fileName,
      buffer: att.buffer,
      source: "email",
      reportingCurrency: profile.preferred_currency || "USD",
      notes: subject ? `Email subject: ${subject}` : "Submitted via email",
    });
    results.push(outcome);
  }

  return NextResponse.json(
    {
      processed: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      results: results.map((r) => ({
        fileName: r.fileName,
        ok: r.ok,
        receiptId: r.receipt?.id ?? null,
        error: r.error ?? null,
      })),
    },
    { status: results.some((r) => r.ok) ? 201 : 400 }
  );
}
