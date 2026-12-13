import type { PoolClient } from "pg";
import type { DuplicateMatches } from "@/lib/receipts/validation";

export async function findDuplicateMatches(
  client: PoolClient,
  params: {
    userId: string;
    receiptId: string;
    fileHash: string;
    merchantName: string | null;
    transactionDate: string | null;
    totalAmount: number | null;
    originalCurrency: string | null;
  }
): Promise<DuplicateMatches> {
  const hashRes = await client.query<{
    id: string;
    file_name: string;
    merchant_name: string | null;
  }>(
    `select id, file_name, merchant_name
     from public.receipts
     where user_id = $1
       and id <> $2
       and file_hash = $3
     order by created_at asc
     limit 1`,
    [params.userId, params.receiptId, params.fileHash]
  );

  const hashRow = hashRes.rows[0];
  let txRow:
    | { id: string; file_name: string; merchant_name: string | null }
    | undefined;

  if (
    params.merchantName &&
    params.transactionDate &&
    params.totalAmount !== null
  ) {
    const txRes = await client.query<{
      id: string;
      file_name: string;
      merchant_name: string | null;
    }>(
      `select id, file_name, merchant_name
       from public.receipts
       where user_id = $1
         and id <> $2
         and lower(trim(coalesce(merchant_name, ''))) = lower(trim($3))
         and transaction_date = $4
         and total_amount = $5
         and coalesce(upper(original_currency), '') = coalesce(upper($6), '')
       order by created_at asc
       limit 1`,
      [
        params.userId,
        params.receiptId,
        params.merchantName,
        params.transactionDate,
        params.totalAmount,
        params.originalCurrency,
      ]
    );
    txRow = txRes.rows[0];
  }

  return {
    hashMatchId: hashRow?.id ?? null,
    hashMatchName: hashRow
      ? hashRow.merchant_name || hashRow.file_name
      : null,
    transactionMatchId: txRow?.id ?? null,
    transactionMatchName: txRow
      ? txRow.merchant_name || txRow.file_name
      : null,
  };
}
