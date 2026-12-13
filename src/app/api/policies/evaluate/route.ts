import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { isBackendConfigured } from "@/lib/env";
import { evaluateAllUserReceipts } from "@/lib/policies/evaluator";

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

  const evaluation = await evaluateAllUserReceipts(user.id);
  return NextResponse.json(evaluation);
}
