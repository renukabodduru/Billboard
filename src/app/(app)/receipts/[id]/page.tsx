import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { withUserDb } from "@/lib/db";
import {
  normalizeLineItemRow,
  normalizeReceiptRow,
} from "@/lib/receipts/queries";
import { ReceiptDetailView } from "@/components/receipts/receipt-detail-view";
import type {
  PolicyViolation,
  ProcessingLog,
  Receipt,
  ReceiptLineItem,
} from "@/types/database";

export const dynamic = "force-dynamic";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ReceiptDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) return null;

  const { id } = await params;
  if (!UUID_REGEX.test(id)) {
    notFound();
  }

  const detail = await withUserDb(user.id, async (client) => {
    const receiptRes = await client.query<Receipt>(
      `select * from public.receipts where id = $1 and user_id = $2`,
      [id, user.id]
    );
    const receipt = receiptRes.rows[0];
    if (!receipt) return null;

    const itemsRes = await client.query<ReceiptLineItem>(
      `select * from public.receipt_line_items
       where receipt_id = $1 and user_id = $2
       order by line_order asc`,
      [id, user.id]
    );
    const logsRes = await client.query<ProcessingLog>(
      `select * from public.processing_logs
       where receipt_id = $1 and user_id = $2
       order by created_at desc`,
      [id, user.id]
    );
    const violationsRes = await client.query<PolicyViolation>(
      `select * from public.policy_violations
       where receipt_id = $1 and user_id = $2
       order by created_at desc`,
      [id, user.id]
    );

    return {
      receipt: normalizeReceiptRow(receipt),
      lineItems: itemsRes.rows.map(normalizeLineItemRow),
      logs: logsRes.rows,
      violations: violationsRes.rows.map((v) => ({
        ...v,
        actual_amount:
          v.actual_amount !== null ? Number(v.actual_amount) : null,
        allowed_limit:
          v.allowed_limit !== null ? Number(v.allowed_limit) : null,
        exceeded_amount:
          v.exceeded_amount !== null ? Number(v.exceeded_amount) : null,
      })),
    };
  });

  if (!detail) {
    notFound();
  }

  return (
    <ReceiptDetailView
      initialReceipt={detail.receipt}
      initialLineItems={detail.lineItems}
      initialLogs={detail.logs}
      initialViolations={detail.violations}
    />
  );
}
