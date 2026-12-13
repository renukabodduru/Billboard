import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { isBackendConfigured } from "@/lib/env";
import { answerSpendingQuestion } from "@/lib/chat/spending-assistant";

const chatRequestSchema = z.object({
  question: z
    .string()
    .trim()
    .min(2, "Please enter a question.")
    .max(500, "Question must be 500 characters or fewer."),
});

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

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = chatRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid question" },
      { status: 400 }
    );
  }

  const result = await answerSpendingQuestion({
    userId: user.id,
    reportingCurrency: user.profile.preferred_currency || "USD",
    question: parsed.data.question,
  });

  return NextResponse.json(result);
}
