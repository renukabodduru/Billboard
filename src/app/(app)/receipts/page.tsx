import { getCurrentUser } from "@/lib/auth";
import { withUserDb } from "@/lib/db";
import { isGeminiConfigured } from "@/lib/receipts/gemini-extract";
import { normalizeReceiptRow } from "@/lib/receipts/queries";
import { ReceiptsWorkspace } from "@/components/receipts/receipts-workspace";
import type { Receipt } from "@/types/database";

export const dynamic = "force-dynamic";

export default async function ReceiptsPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  const receipts = await withUserDb(user.id, async (client) => {
    const res = await client.query<Receipt>(
      `select * from public.receipts
       where user_id = $1
       order by created_at desc
       limit 200`,
      [user.id]
    );
    return res.rows.map(normalizeReceiptRow);
  });

  return (
    <ReceiptsWorkspace
      initialReceipts={receipts}
      geminiConfigured={isGeminiConfigured()}
      reportingCurrency={user.profile.preferred_currency || "USD"}
    />
  );
}
