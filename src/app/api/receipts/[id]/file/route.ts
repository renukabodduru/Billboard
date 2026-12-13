import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { withUserDb } from "@/lib/db";
import { isBackendConfigured } from "@/lib/env";
import { loadReceiptFileBuffer } from "@/lib/storage";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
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

  const record = await withUserDb(user.id, async (client) => {
    const res = await client.query<{
      file_path: string;
      file_name: string;
      file_mime_type: string;
    }>(
      `select file_path, file_name, file_mime_type
       from public.receipts
       where id = $1 and user_id = $2`,
      [id, user.id]
    );
    return res.rows[0] ?? null;
  });

  if (!record) {
    return NextResponse.json({ error: "Receipt not found" }, { status: 404 });
  }

  try {
    const fileBuffer = await loadReceiptFileBuffer({
      userId: user.id,
      receiptId: id,
      filePath: record.file_path,
    });
    const safeDownloadName = record.file_name.replace(/"/g, "");
    return new NextResponse(new Uint8Array(fileBuffer), {
      status: 200,
      headers: {
        "Content-Type": record.file_mime_type,
        "Content-Disposition": `inline; filename="${safeDownloadName}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Receipt file could not be read from storage." },
      { status: 404 }
    );
  }
}
