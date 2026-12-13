import { getCurrentUser } from "@/lib/auth";
import { withUserDb } from "@/lib/db";
import { toIsoDateString } from "@/lib/utils";
import { getGroupLedger, listUserGroups } from "@/lib/splits/queries";
import {
  SplitsWorkspace,
  type AssignableReceiptOption,
} from "@/components/splits/splits-workspace";

export const dynamic = "force-dynamic";

export default async function SplitsPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  const groups = await listUserGroups(user.id);
  const initialLedger = groups[0]
    ? await getGroupLedger(user.id, groups[0].id)
    : null;

  const assignableReceipts = await withUserDb(user.id, async (client) => {
    const res = await client.query<{
      id: string;
      merchant_name: string | null;
      transaction_date: string | null;
      total_amount: string | null;
      original_currency: string | null;
      file_name: string;
    }>(
      `select id, merchant_name, transaction_date::text, total_amount::text, original_currency, file_name
       from public.receipts
       where user_id = $1
       order by created_at desc
       limit 100`,
      [user.id]
    );
    return res.rows.map(
      (r): AssignableReceiptOption => ({
        id: r.id,
        merchant_name: r.merchant_name,
        transaction_date: toIsoDateString(r.transaction_date),
        total_amount: r.total_amount !== null ? Number(r.total_amount) : null,
        original_currency: r.original_currency,
        file_name: r.file_name,
      })
    );
  });

  return (
    <SplitsWorkspace
      initialGroups={groups}
      initialLedger={initialLedger}
      assignableReceipts={assignableReceipts}
      defaultCurrency={user.profile.preferred_currency || "USD"}
    />
  );
}
