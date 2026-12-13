import { simpleParser } from "mailparser";

export interface ParsedInboundAttachment {
  fileName: string;
  contentType: string;
  buffer: Buffer;
}

export interface ParsedInboundEmail {
  fromAddress: string | null;
  toAddresses: string[];
  subject: string | null;
  attachments: ParsedInboundAttachment[];
}

export function extractEmailAddress(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const match = raw.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  return match ? match[0].toLowerCase() : null;
}

export function extractSubmissionTokenFromRecipients(
  recipients: string[]
): string | null {
  for (const recipient of recipients) {
    // Matches receipts+<32hex>@... or <32hex>@...
    const plusMatch = recipient.match(/\+([a-f0-9]{32})@/i);
    if (plusMatch) return plusMatch[1].toLowerCase();

    const directMatch = recipient.match(/(?:^|<|\s)([a-f0-9]{32})@/i);
    if (directMatch) return directMatch[1].toLowerCase();
  }
  return null;
}

export async function parseRawEmlBuffer(
  rawEml: Buffer | string
): Promise<ParsedInboundEmail> {
  const parsed = await simpleParser(rawEml);

  const fromText = parsed.from?.value?.[0]?.address ?? parsed.from?.text ?? null;
  const toList: string[] = [];

  const toObjects = Array.isArray(parsed.to)
    ? parsed.to
    : parsed.to
      ? [parsed.to]
      : [];

  for (const entry of toObjects) {
    for (const v of entry.value ?? []) {
      if (v.address) toList.push(v.address.toLowerCase());
    }
  }

  const attachments: ParsedInboundAttachment[] = (parsed.attachments ?? []).map(
    (att, idx) => ({
      fileName: att.filename || `email-attachment-${idx + 1}`,
      contentType: att.contentType || "application/octet-stream",
      buffer: Buffer.isBuffer(att.content)
        ? att.content
        : Buffer.from(att.content),
    })
  );

  return {
    fromAddress: extractEmailAddress(fromText),
    toAddresses: toList,
    subject: parsed.subject ?? null,
    attachments,
  };
}
