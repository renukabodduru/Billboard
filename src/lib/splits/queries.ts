import { withUserDb } from "@/lib/db";
import { toIsoDateString } from "@/lib/utils";
import {
  computeGroupBalancesAndSettlements,
  type MemberBalanceSummary,
  type SuggestedSettlement,
} from "@/lib/splits/settlements";
import type {
  ExpenseGroup,
  ExpenseSplit,
  GroupMember,
  Settlement,
} from "@/types/database";

export interface GroupSummaryItem extends ExpenseGroup {
  member_count: number;
  split_count: number;
  total_spend: number;
}

export interface GroupSplitWithMeta extends ExpenseSplit {
  receipt_merchant: string | null;
  receipt_file_name: string | null;
  paid_by_name: string;
}

export interface GroupLedgerPayload {
  group: ExpenseGroup;
  members: GroupMember[];
  splits: GroupSplitWithMeta[];
  recordedSettlements: Settlement[];
  totalGroupSpend: number;
  memberBalances: MemberBalanceSummary[];
  suggestedSettlements: SuggestedSettlement[];
}

export async function listUserGroups(
  userId: string
): Promise<GroupSummaryItem[]> {
  return withUserDb(userId, async (client) => {
    const res = await client.query<
      ExpenseGroup & {
        member_count: string;
        split_count: string;
        total_spend: string;
      }
    >(
      `select g.*,
              (select count(*)::text from public.group_members m where m.group_id = g.id) as member_count,
              (select count(*)::text from public.expense_splits s where s.group_id = g.id) as split_count,
              coalesce((select sum(s.total_amount) from public.expense_splits s where s.group_id = g.id), 0)::text as total_spend
       from public.expense_groups g
       where g.owner_id = $1
          or exists (
            select 1 from public.group_members gm
            where gm.group_id = g.id and gm.user_id = $1
          )
       order by g.created_at desc`,
      [userId]
    );

    return res.rows.map((r) => ({
      ...r,
      member_count: Number(r.member_count),
      split_count: Number(r.split_count),
      total_spend: Number(r.total_spend),
    }));
  });
}

export async function getGroupLedger(
  userId: string,
  groupId: string
): Promise<GroupLedgerPayload | null> {
  return withUserDb(userId, async (client) => {
    const groupRes = await client.query<ExpenseGroup>(
      `select g.*
       from public.expense_groups g
       where g.id = $1
         and (
           g.owner_id = $2
           or exists (
             select 1 from public.group_members gm
             where gm.group_id = g.id and gm.user_id = $2
           )
         )`,
      [groupId, userId]
    );

    const group = groupRes.rows[0];
    if (!group) return null;

    const membersRes = await client.query<GroupMember>(
      `select * from public.group_members
       where group_id = $1
       order by case when role = 'owner' then 0 else 1 end, created_at asc`,
      [groupId]
    );
    const splitsRes = await client.query<GroupSplitWithMeta>(
      `select s.*,
              r.merchant_name as receipt_merchant,
              r.file_name as receipt_file_name,
              m.display_name as paid_by_name
       from public.expense_splits s
       join public.group_members m on m.id = s.paid_by_member_id
       left join public.receipts r on r.id = s.receipt_id
       where s.group_id = $1
       order by s.expense_date desc, s.created_at desc`,
      [groupId]
    );
    const settlementsRes = await client.query<Settlement>(
      `select * from public.settlements
       where group_id = $1
       order by created_at desc`,
      [groupId]
    );

    const members = membersRes.rows;
    const memberNameById = new Map(members.map((m) => [m.id, m.display_name]));
    const splits: GroupSplitWithMeta[] = splitsRes.rows.map((s) => {
      const payers = Array.isArray(s.payers) ? s.payers : [];
      const activePayers = payers.filter((p) => Number(p.amount) > 0);
      const paidBySummary =
        activePayers.length > 1
          ? activePayers
              .map(
                (p) =>
                  `${memberNameById.get(p.member_id) ?? "Member"} (${Number(
                    p.amount
                  ).toFixed(2)})`
              )
              .join(", ")
          : s.paid_by_name;

      return {
        ...s,
        paid_by_name: paidBySummary,
        payers,
        expense_date: toIsoDateString(s.expense_date) ?? "",
        total_amount: Number(s.total_amount),
        shares: Array.isArray(s.shares) ? s.shares : [],
      };
    });
    const recordedSettlements: Settlement[] = settlementsRes.rows.map((st) => ({
      ...st,
      amount: Number(st.amount),
    }));

    const { totalGroupSpend, memberBalances, suggestedSettlements } =
      computeGroupBalancesAndSettlements({
        currency: group.default_currency,
        members,
        splits,
        recordedSettlements,
      });

    return {
      group,
      members,
      splits,
      recordedSettlements,
      totalGroupSpend,
      memberBalances,
      suggestedSettlements,
    };
  });
}
