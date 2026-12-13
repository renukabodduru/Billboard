import { NextResponse } from "next/server";
import { query, queryOne } from "@/lib/db";
import { getAppUrl, isDatabaseConfigured } from "@/lib/env";
import { timingSafeSecretEqual } from "@/lib/integrations/security";
import { ingestReceiptBuffer } from "@/lib/receipts/ingest";
import { formatCurrency } from "@/lib/utils";
import type { PolicyViolation } from "@/types/database";

interface TelegramUpdate {
  message?: {
    message_id: number;
    chat: { id: number; type: string };
    from?: { id: number; username?: string; first_name?: string };
    text?: string;
    caption?: string;
    photo?: Array<{ file_id: string; file_size?: number }>;
    document?: {
      file_id: string;
      file_name?: string;
      mime_type?: string;
      file_size?: number;
    };
  };
}

async function sendTelegramMessage(
  botToken: string,
  chatId: number,
  text: string
): Promise<void> {
  await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
    }),
  }).catch(() => {});
}

async function downloadTelegramFile(
  botToken: string,
  fileId: string
): Promise<{ buffer: Buffer; filePath: string } | null> {
  const metaRes = await fetch(
    `https://api.telegram.org/bot${botToken}/getFile?file_id=${encodeURIComponent(
      fileId
    )}`
  );
  if (!metaRes.ok) return null;

  const metaJson = (await metaRes.json()) as {
    ok: boolean;
    result?: { file_path?: string };
  };
  const filePath = metaJson.result?.file_path;
  if (!metaJson.ok || !filePath) return null;

  const fileRes = await fetch(
    `https://api.telegram.org/file/bot${botToken}/${filePath}`
  );
  if (!fileRes.ok) return null;

  const arrayBuffer = await fileRes.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuffer),
    filePath,
  };
}

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "Database is not configured" },
      { status: 503 }
    );
  }

  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET;

  if (!botToken || !webhookSecret) {
    return NextResponse.json(
      { error: "Telegram bot secrets are not configured" },
      { status: 503 }
    );
  }

  const providedSecret = request.headers.get("x-telegram-bot-api-secret-token");
  if (!timingSafeSecretEqual(providedSecret, webhookSecret)) {
    return NextResponse.json({ error: "Unauthorized webhook" }, { status: 401 });
  }

  let update: TelegramUpdate;
  try {
    update = (await request.json()) as TelegramUpdate;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const msg = update.message;
  if (!msg) {
    return NextResponse.json({ ok: true });
  }

  const chatId = msg.chat.id;
  const username = msg.from?.username ?? null;
  const text = (msg.text || "").trim();

  // 1. Handle one-time verification code linking: /start <CODE> or /link <CODE>
  const linkMatch = text.match(/^\/(?:start|link)\s+([A-Z0-9-]{6,32})$/i);
  if (linkMatch) {
    const code = linkMatch[1].trim().toUpperCase();

    const matchedProfile = await queryOne<{
      id: string;
      email: string | null;
    }>(
      `update public.profiles
       set telegram_chat_id = $1,
           telegram_username = $2,
           telegram_link_code = null,
           telegram_link_expires_at = null
       where telegram_link_code = $3
         and telegram_link_expires_at > now()
       returning id, email`,
      [chatId, username, code]
    );

    if (!matchedProfile) {
      await sendTelegramMessage(
        botToken,
        chatId,
        "That verification code is invalid or expired. Generate a new one in LedgerLens Settings and send /link <CODE>."
      );
      return NextResponse.json({ ok: true });
    }

    await sendTelegramMessage(
      botToken,
      chatId,
      `Verified and linked to ${
        matchedProfile.email ?? "your LedgerLens account"
      }. Send any receipt photo or PDF here to extract and track it.`
    );
    return NextResponse.json({ ok: true });
  }

  if (text === "/start" || text === "/help") {
    await sendTelegramMessage(
      botToken,
      chatId,
      "Welcome to LedgerLens. To connect your account, open Settings in LedgerLens, generate a Telegram link code, and send /link <CODE>."
    );
    return NextResponse.json({ ok: true });
  }

  if (text === "/unlink") {
    await query(
      `update public.profiles
       set telegram_chat_id = null,
           telegram_username = null
       where telegram_chat_id = $1`,
      [chatId]
    );
    await sendTelegramMessage(
      botToken,
      chatId,
      "Your Telegram account has been unlinked from LedgerLens."
    );
    return NextResponse.json({ ok: true });
  }

  // 2. Strictly verify linked chat_id (NEVER trust Telegram username alone)
  const linkedProfile = await queryOne<{
    id: string;
    email: string | null;
    preferred_currency: string;
  }>(
    `select id, email, preferred_currency
     from public.profiles
     where telegram_chat_id = $1`,
    [chatId]
  );

  if (!linkedProfile) {
    await sendTelegramMessage(
      botToken,
      chatId,
      "Account not linked. Generate a one-time link code in LedgerLens Settings and send /link <CODE> before uploading receipts."
    );
    return NextResponse.json({ ok: true });
  }

  if (text === "/status") {
    await sendTelegramMessage(
      botToken,
      chatId,
      `Linked to ${linkedProfile.email ?? "LedgerLens"} (Reporting currency: ${
        linkedProfile.preferred_currency
      }).`
    );
    return NextResponse.json({ ok: true });
  }

  // 3. Process photo or PDF/image document
  let fileId: string | null = null;
  let fileName = `telegram-receipt-${Date.now()}.jpg`;

  if (msg.photo && msg.photo.length > 0) {
    fileId = msg.photo[msg.photo.length - 1].file_id;
    fileName = `telegram-photo-${msg.message_id}.jpg`;
  } else if (msg.document) {
    fileId = msg.document.file_id;
    fileName =
      msg.document.file_name || `telegram-document-${msg.message_id}`;
  }

  if (!fileId) {
    await sendTelegramMessage(
      botToken,
      chatId,
      "Send a receipt photo (JPG/PNG) or PDF document to process it."
    );
    return NextResponse.json({ ok: true });
  }

  const downloaded = await downloadTelegramFile(botToken, fileId);
  if (!downloaded) {
    await sendTelegramMessage(
      botToken,
      chatId,
      "Could not download the file from Telegram. Please try sending it again."
    );
    return NextResponse.json({ ok: true });
  }

  const outcome = await ingestReceiptBuffer({
    userId: linkedProfile.id,
    fileName,
    buffer: downloaded.buffer,
    source: "telegram",
    reportingCurrency: linkedProfile.preferred_currency || "USD",
    notes: msg.caption ? `Telegram caption: ${msg.caption}` : null,
  });

  if (!outcome.ok || !outcome.receipt) {
    await sendTelegramMessage(
      botToken,
      chatId,
      `Could not process "${fileName}": ${outcome.error ?? "Unsupported file."}`
    );
    return NextResponse.json({ ok: true });
  }

  const r = outcome.receipt;
  const violations = await query<PolicyViolation>(
    `select policy_name, violated_condition
     from public.policy_violations
     where receipt_id = $1 and user_id = $2 and status = 'open'`,
    [r.id, linkedProfile.id]
  );

  const openWarnings = r.validation_warnings.filter((w) => !w.resolved).length;
  const summaryLines = [
    `Receipt processed (${r.status})`,
    `Merchant: ${r.merchant_name ?? "Unidentified"}`,
    `Date: ${r.transaction_date ?? "Missing"}`,
    `Original: ${
      r.total_amount !== null
        ? formatCurrency(r.total_amount, r.original_currency ?? "USD")
        : "Unreadable"
    }`,
    `Converted (${r.reporting_currency ?? linkedProfile.preferred_currency}): ${
      r.converted_amount !== null
        ? formatCurrency(
            r.converted_amount,
            r.reporting_currency ?? linkedProfile.preferred_currency
          )
        : "Unavailable"
    }`,
    `Category: ${r.category ?? "Unassigned"}`,
    `Validation warnings: ${openWarnings}`,
    `Policy violations: ${violations.length}`,
    `View: ${getAppUrl()}/receipts/${r.id}`,
  ];

  await sendTelegramMessage(botToken, chatId, summaryLines.join("\n"));
  return NextResponse.json({ ok: true });
}
