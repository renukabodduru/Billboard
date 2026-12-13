import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { withUserDb } from "@/lib/db";
import { isBackendConfigured } from "@/lib/env";
import {
  ingestReceiptBuffer,
  type IngestReceiptOutcome,
} from "@/lib/receipts/ingest";
import { normalizeReceiptRow } from "@/lib/receipts/queries";
import type { Receipt } from "@/types/database";

export async function GET(request: Request) {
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

  const { searchParams } = new URL(request.url);
  const q = searchParams.get("q")?.trim() || "";
  const status = searchParams.get("status")?.trim() || "";
  const category = searchParams.get("category")?.trim() || "";

  const conditions: string[] = ["user_id = $1"];
  const params: unknown[] = [user.id];

  if (q) {
    params.push(`%${q}%`);
    conditions.push(
      `(coalesce(merchant_name, '') ilike $${params.length} or file_name ilike $${params.length} or coalesce(notes, '') ilike $${params.length})`
    );
  }

  if (status && status !== "all") {
    params.push(status);
    conditions.push(`status = $${params.length}`);
  }

  if (category && category !== "all") {
    params.push(category);
    conditions.push(`category = $${params.length}`);
  }

  const rows = await withUserDb(user.id, async (client) => {
    const res = await client.query<Receipt>(
      `select * from public.receipts
       where ${conditions.join(" and ")}
       order by created_at desc
       limit 200`,
      params
    );
    return res.rows.map(normalizeReceiptRow);
  });

  return NextResponse.json({ receipts: rows });
}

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

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Expected multipart/form-data upload." },
      { status: 400 }
    );
  }

  const rawFiles = formData
    .getAll("files")
    .concat(formData.getAll("file"))
    .filter((entry): entry is File => entry instanceof File);

  if (rawFiles.length === 0) {
    return NextResponse.json(
      { error: "No receipt files provided." },
      { status: 400 }
    );
  }

  if (rawFiles.length > 10) {
    return NextResponse.json(
      { error: "Maximum 10 files per batch request." },
      { status: 400 }
    );
  }

  const results: IngestReceiptOutcome[] = [];

  for (const file of rawFiles) {
    const buffer = Buffer.from(await file.arrayBuffer());
    const outcome = await ingestReceiptBuffer({
      userId: user.id,
      fileName: file.name,
      buffer,
      source: "web",
      reportingCurrency: user.profile.preferred_currency || "USD",
    });
    results.push(outcome);
  }

  const anySuccess = results.some((r) => r.ok);
  return NextResponse.json(
    { results },
    { status: anySuccess ? 201 : 400 }
  );
}
