import { withUserDb } from "@/lib/db";
import {
  convertReceiptCurrency,
  persistReceiptConversion,
} from "@/lib/fx/rates";
import { toIsoDateString } from "@/lib/utils";

interface ReceiptConversionCandidate {
  id: string;
  total_amount: string | null;
  original_currency: string | null;
  transaction_date: string | null;
}

export async function reconvertUserReceipts(
  userId: string,
  reportingCurrency: string
): Promise<{ total: number; converted: number; unavailable: number }> {
  const rows = await withUserDb(userId, async (client) => {
    const res = await client.query<ReceiptConversionCandidate>(
      `select id, total_amount::text, original_currency, transaction_date::text
       from public.receipts
       where user_id = $1`,
      [userId]
    );
    return res.rows;
  });

  let converted = 0;
  let unavailable = 0;

  for (const row of rows) {
    const totalAmount =
      row.total_amount !== null ? Number(row.total_amount) : null;
    const txDate = toIsoDateString(row.transaction_date);

    const conversion = await convertReceiptCurrency({
      totalAmount,
      originalCurrency: row.original_currency,
      transactionDate: txDate,
      reportingCurrency,
    });

    await withUserDb(userId, (client) =>
      persistReceiptConversion(client, {
        userId,
        receiptId: row.id,
        conversion,
      })
    );

    if (conversion.convertedAmount !== null) {
      converted++;
    } else if (totalAmount !== null && row.original_currency) {
      unavailable++;
    }
  }

  return {
    total: rows.length,
    converted,
    unavailable,
  };
}
