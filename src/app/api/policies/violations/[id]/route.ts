import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { withUserDb } from "@/lib/db";
import { isBackendConfigured } from "@/lib/env";
import type { PolicyViolation } from "@/types/database";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const statusSchema = z.object({
  status: z.enum(["open", "acknowledged", "dismissed"]),
});

export async function PATCH(
  request: Request,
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
    return NextResponse.json(
      { error: "Invalid violation ID" },
      { status: 400 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = statusSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid status" },
      { status: 400 }
    );
  }

  const nextStatus = parsed.data.status;

  const updated = await withUserDb(user.id, async (client) => {
    const res = await client.query<PolicyViolation>(
      `update public.policy_violations
       set status = $1,
           resolved_at = case when $1 = 'open' then null else now() end
       where id = $2 and user_id = $3
       returning *`,
      [nextStatus, id, user.id]
    );
    return res.rows[0] ?? null;
  });

  if (!updated) {
    return NextResponse.json(
      { error: "Policy violation not found" },
      { status: 404 }
    );
  }

  return NextResponse.json({
    violation: {
      ...updated,
      actual_amount:
        updated.actual_amount !== null ? Number(updated.actual_amount) : null,
      allowed_limit:
        updated.allowed_limit !== null ? Number(updated.allowed_limit) : null,
      exceeded_amount:
        updated.exceeded_amount !== null
          ? Number(updated.exceeded_amount)
          : null,
    },
  });
}
