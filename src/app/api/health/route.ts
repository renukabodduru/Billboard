import { NextResponse } from "next/server";
import { isAuthConfigured, isDatabaseConfigured } from "@/lib/env";

export async function GET() {
  return NextResponse.json({
    status: "ok",
    service: "LedgerLens",
    database: "neon",
    stage: 1,
    databaseConfigured: isDatabaseConfigured(),
    authConfigured: isAuthConfigured(),
    timestamp: new Date().toISOString(),
  });
}
