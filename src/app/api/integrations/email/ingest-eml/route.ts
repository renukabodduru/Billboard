import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { isBackendConfigured } from "@/lib/env";
import { parseRawEmlBuffer } from "@/lib/integrations/email-parser";
import {
  ingestReceiptBuffer,
  type IngestReceiptOutcome,
} from "@/lib/receipts/ingest";

export async function POST(request: Request) {
  if (!isBackendConfigured()) {
    return NextResponse.json(
      { error: "Database is not configured" },
      { status: 503 }
    );
  }

  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!user.profile.email_submission_verified) {
    return NextResponse.json(
      {
        error:
          "Enable and verify your email receipt submission channel in Settings first.",
      },
      { status: 403 }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Expected multipart/form-data with an .eml file." },
      { status: 400 }
    );
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: "Provide an .eml file." },
      { status: 400 }
    );
  }

  if (file.size > 25 * 1024 * 1024) {
    return NextResponse.json(
      { error: "Email file exceeds 25 MB limit." },
      { status: 400 }
    );
  }

  const rawBuffer = Buffer.from(await file.arrayBuffer());
  const parsed = await parseRawEmlBuffer(rawBuffer);

  if (parsed.attachments.length === 0) {
    return NextResponse.json(
      { error: "No attachments found inside this .eml email." },
      { status: 400 }
    );
  }

  const results: IngestReceiptOutcome[] = [];
  for (const att of parsed.attachments) {
    const outcome = await ingestReceiptBuffer({
      userId: user.id,
      fileName: att.fileName,
      buffer: att.buffer,
      source: "email",
      reportingCurrency: user.profile.preferred_currency || "USD",
      notes: parsed.subject
        ? `Forwarded email: ${parsed.subject}`
        : "Forwarded .eml receipt",
    });
    results.push(outcome);
  }

  return NextResponse.json(
    {
      subject: parsed.subject,
      processed: results.filter((r) => r.ok).length,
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
