import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { isBackendConfigured } from "@/lib/env";
import { getExpenseAnalytics } from "@/lib/analytics/queries";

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
  const from = searchParams.get("from")?.trim() || undefined;
  const to = searchParams.get("to")?.trim() || undefined;
  const category = searchParams.get("category")?.trim() || undefined;
  const merchant = searchParams.get("merchant")?.trim() || undefined;
  const currency = searchParams.get("currency")?.trim() || undefined;

  const isoDateRe = /^\d{4}-\d{2}-\d{2}$/;
  if ((from && !isoDateRe.test(from)) || (to && !isoDateRe.test(to))) {
    return NextResponse.json(
      { error: "Invalid date filter format. Use YYYY-MM-DD." },
      { status: 400 }
    );
  }

  const analytics = await getExpenseAnalytics(
    user.id,
    user.profile.preferred_currency || "USD",
    user.profile.monthly_budget,
    { from, to, category, merchant, currency }
  );

  return NextResponse.json(analytics);
}
