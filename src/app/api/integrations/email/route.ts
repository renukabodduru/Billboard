import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { withUserDb } from "@/lib/db";
import { isBackendConfigured } from "@/lib/env";
import type { Profile } from "@/types/database";

const emailActionSchema = z.object({
  action: z.enum(["verify", "disable", "rotate"]),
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

  const parsed = emailActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid action" },
      { status: 400 }
    );
  }

  const { action } = parsed.data;

  const updated = await withUserDb(user.id, async (client) => {
    if (action === "rotate") {
      const nextToken = crypto.randomBytes(16).toString("hex");
      const res = await client.query<Profile>(
        `update public.profiles
         set email_submission_token = $1
         where id = $2
         returning *`,
        [nextToken, user.id]
      );
      return res.rows[0];
    }

    const verified = action === "verify";
    const res = await client.query<Profile>(
      `update public.profiles
       set email_submission_verified = $1
       where id = $2
       returning *`,
      [verified, user.id]
    );
    return res.rows[0];
  });

  return NextResponse.json({
    profile: {
      ...updated,
      monthly_budget:
        updated.monthly_budget !== null ? Number(updated.monthly_budget) : null,
    },
  });
}
