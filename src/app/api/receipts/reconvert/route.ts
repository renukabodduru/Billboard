import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { isBackendConfigured } from "@/lib/env";
import { reconvertUserReceipts } from "@/lib/fx/reconvert";

export async function POST() {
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

  const targetCurrency = user.profile.preferred_currency || "USD";
  const summary = await reconvertUserReceipts(user.id, targetCurrency);

  return NextResponse.json({
    reportingCurrency: targetCurrency,
    ...summary,
  });
}
