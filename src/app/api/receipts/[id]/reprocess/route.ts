import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { withUserDb } from "@/lib/db";
import { isBackendConfigured } from "@/lib/env";
import { processReceiptExtraction } from "@/lib/receipts/pipeline";
import { normalizeReceiptRow } from "@/lib/receipts/queries";
import { loadReceiptFileBuffer } from "@/lib/storage";
import type { Receipt } from "@/types/database";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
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

  const { id } = await context.params;
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json({ error: "Invalid receipt ID" }, { status: 400 });
  }

  const receipt = await withUserDb(user.id, async (client) => {
    const res = await client.query<Receipt>(
      `select * from public.receipts where id = $1 and user_id = $2`,
      [id, user.id]
    );
    return res.rows[0] ?? null;
  });

  if (!receipt) {
    return NextResponse.json({ error: "Receipt not found" }, { status: 404 });
  }

  try {
    const buffer = await loadReceiptFileBuffer({
      userId: user.id,
      receiptId: receipt.id,
      filePath: receipt.file_path,
    });
    const updated = await processReceiptExtraction({
      userId: user.id,
      receiptId: receipt.id,
      buffer,
      mimeType: receipt.file_mime_type,
      reportingCurrency: user.profile.preferred_currency || "USD",
    });

    return NextResponse.json({
      receipt: updated ? normalizeReceiptRow(updated) : null,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to reprocess receipt.",
      },
      { status: 500 }
    );
  }
}
