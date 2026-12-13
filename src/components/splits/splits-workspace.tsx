"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Pencil,
  Plus,
  ReceiptText,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import type {
  GroupLedgerPayload,
  GroupSplitWithMeta,
  GroupSummaryItem,
} from "@/lib/splits/queries";
import { SUPPORTED_CURRENCIES, formatCurrency } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export interface AssignableReceiptOption {
  id: string;
  merchant_name: string | null;
  transaction_date: string | null;
  total_amount: number | null;
  original_currency: string | null;
  file_name: string;
}

interface SplitsWorkspaceProps {
  initialGroups: GroupSummaryItem[];
  initialLedger: GroupLedgerPayload | null;
  assignableReceipts: AssignableReceiptOption[];
  defaultCurrency: string;
}

export function SplitsWorkspace({
  initialGroups,
  initialLedger,
  assignableReceipts,
  defaultCurrency,
}: SplitsWorkspaceProps) {
  const router = useRouter();
  const [groups, setGroups] = useState<GroupSummaryItem[]>(initialGroups);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(
    initialLedger?.group.id ?? initialGroups[0]?.id ?? null
  );
  const [ledger, setLedger] = useState<GroupLedgerPayload | null>(initialLedger);
  const [loadingLedger, setLoadingLedger] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create group form
  const [showNewGroup, setShowNewGroup] = useState(initialGroups.length === 0);
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupCurrency, setNewGroupCurrency] = useState(defaultCurrency);
  const [newParticipantsText, setNewParticipantsText] = useState("");
  const [creatingGroup, setCreatingGroup] = useState(false);

  // Add member form
  const [memberName, setMemberName] = useState("");
  const [memberEmail, setMemberEmail] = useState("");
  const [addingMember, setAddingMember] = useState(false);

  // Add expense split form
  const [selectedReceiptId, setSelectedReceiptId] = useState<string>("none");
  const [description, setDescription] = useState("");
  const [expenseDate, setExpenseDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [totalAmount, setTotalAmount] = useState("");
  const [expenseCurrency, setExpenseCurrency] = useState(
    initialLedger?.group.default_currency ?? defaultCurrency
  );
  const [paidByMemberId, setPaidByMemberId] = useState(
    initialLedger?.members[0]?.id ?? ""
  );
  const [payerMode, setPayerMode] = useState<"single" | "multiple">("single");
  const [multiPayerAmounts, setMultiPayerAmounts] = useState<
    Record<string, string>
  >({});
  const [editingSplitId, setEditingSplitId] = useState<string | null>(null);
  const [splitType, setSplitType] = useState<"equal" | "custom">("equal");
  const [equalParticipantIds, setEqualParticipantIds] = useState<string[]>(
    () => initialLedger?.members.map((m) => m.id) ?? []
  );
  const [customAmounts, setCustomAmounts] = useState<Record<string, string>>(
    {}
  );
  const [savingSplit, setSavingSplit] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const syncFormToLedger = useCallback((nextLedger: GroupLedgerPayload | null) => {
    if (!nextLedger) return;
    setExpenseCurrency(nextLedger.group.default_currency);
    setPaidByMemberId(nextLedger.members[0]?.id ?? "");
    setPayerMode("single");
    setMultiPayerAmounts({});
    setEditingSplitId(null);
    setEqualParticipantIds(nextLedger.members.map((m) => m.id));
    setCustomAmounts({});
  }, []);

  const refreshGroupsAndLedger = useCallback(
    async (targetGroupId?: string | null) => {
      const idToLoad = targetGroupId ?? selectedGroupId;
      setLoadingLedger(true);
      try {
        const groupsRes = await fetch("/api/splits/groups");
        if (groupsRes.ok) {
          const gData = await groupsRes.json();
          setGroups(gData.groups ?? []);
        }
        if (idToLoad) {
          const ledgerRes = await fetch(`/api/splits/groups/${idToLoad}`);
          if (ledgerRes.ok) {
            const lData = (await ledgerRes.json()) as GroupLedgerPayload;
            setLedger(lData);
            syncFormToLedger(lData);
          } else {
            setLedger(null);
          }
        } else {
          setLedger(null);
        }
      } finally {
        setLoadingLedger(false);
      }
    },
    [selectedGroupId, syncFormToLedger]
  );

  function handleSelectGroup(groupId: string) {
    setSelectedGroupId(groupId);
    void refreshGroupsAndLedger(groupId);
  }

  function handleSelectReceipt(receiptId: string) {
    setSelectedReceiptId(receiptId);
    if (receiptId === "none") return;
    const found = assignableReceipts.find((r) => r.id === receiptId);
    if (!found) return;
    setDescription(found.merchant_name || found.file_name);
    if (found.transaction_date) setExpenseDate(found.transaction_date);
    if (found.total_amount !== null) setTotalAmount(String(found.total_amount));
    if (found.original_currency) setExpenseCurrency(found.original_currency);
  }

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setCreatingGroup(true);

    const participants = newParticipantsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((name) => ({ display_name: name }));

    try {
      const res = await fetch("/api/splits/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newGroupName.trim(),
          default_currency: newGroupCurrency,
          participants,
        }),
      });
      const payload = await res.json();
      if (!res.ok) {
        setError(payload.error || "Could not create expense group.");
        return;
      }

      setNewGroupName("");
      setNewParticipantsText("");
      setShowNewGroup(false);
      setSelectedGroupId(payload.group.id);
      await refreshGroupsAndLedger(payload.group.id);
      setNotice(`Group "${payload.group.name}" created.`);
      router.refresh();
    } finally {
      setCreatingGroup(false);
    }
  }

  async function handleAddMember(e: React.FormEvent) {
    e.preventDefault();
    if (!ledger) return;
    setError(null);
    setAddingMember(true);
    try {
      const res = await fetch(`/api/splits/groups/${ledger.group.id}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          display_name: memberName.trim(),
          email: memberEmail.trim() || null,
        }),
      });
      const payload = await res.json();
      if (!res.ok) {
        setError(payload.error || "Could not add participant.");
        return;
      }
      setMemberName("");
      setMemberEmail("");
      await refreshGroupsAndLedger(ledger.group.id);
    } finally {
      setAddingMember(false);
    }
  }

  async function handleRemoveMember(memberId: string, displayName: string) {
    if (!ledger) return;
    setBusyId(`member-${memberId}`);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/splits/groups/${ledger.group.id}/members?memberId=${memberId}`,
        { method: "DELETE" }
      );
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(payload.error || "Could not remove participant.");
        return;
      }
      await refreshGroupsAndLedger(ledger.group.id);
      setNotice(`Removed participant "${displayName}".`);
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  function startEditSplit(s: GroupSplitWithMeta) {
    setError(null);
    setNotice(null);
    setEditingSplitId(s.id);
    setSelectedReceiptId(s.receipt_id ?? "none");
    setDescription(s.description);
    setExpenseDate(s.expense_date);
    setTotalAmount(String(s.total_amount));
    setExpenseCurrency(s.currency);
    setPaidByMemberId(s.paid_by_member_id);

    const activePayers = Array.isArray(s.payers)
      ? s.payers.filter((p) => Number(p.amount) > 0)
      : [];
    if (activePayers.length > 1) {
      setPayerMode("multiple");
      const nextPayers: Record<string, string> = {};
      for (const p of activePayers) {
        nextPayers[p.member_id] = String(p.amount);
      }
      setMultiPayerAmounts(nextPayers);
    } else {
      setPayerMode("single");
      setMultiPayerAmounts({});
    }

    setSplitType(s.split_type);
    if (s.split_type === "equal") {
      setEqualParticipantIds(s.shares.map((sh) => sh.member_id));
      setCustomAmounts({});
    } else {
      const nextShares: Record<string, string> = {};
      for (const sh of s.shares) {
        nextShares[sh.member_id] = String(sh.amount);
      }
      setCustomAmounts(nextShares);
    }
  }

  function cancelEditSplit() {
    setEditingSplitId(null);
    setSelectedReceiptId("none");
    setDescription("");
    setTotalAmount("");
    setPayerMode("single");
    setMultiPayerAmounts({});
    setCustomAmounts({});
    if (ledger) {
      setExpenseCurrency(ledger.group.default_currency);
      setEqualParticipantIds(ledger.members.map((m) => m.id));
    }
  }

  async function handleAddExpense(e: React.FormEvent) {
    e.preventDefault();
    if (!ledger) return;
    setError(null);
    setNotice(null);

    const amt = Number(totalAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError("Enter a valid positive expense amount.");
      return;
    }

    if (splitType === "equal" && equalParticipantIds.length === 0) {
      setError("Select at least one participant for the equal split.");
      return;
    }

    const payersPayload =
      payerMode === "multiple"
        ? ledger.members
            .map((m) => ({
              member_id: m.id,
              amount: Number(multiPayerAmounts[m.id] || "0"),
            }))
            .filter((p) => p.amount > 0)
        : undefined;

    if (payerMode === "multiple") {
      const payerTotal = (payersPayload ?? []).reduce((a, b) => a + b.amount, 0);
      if (Math.abs(payerTotal - amt) > 0.01) {
        setError(
          `Multiple-payer contributions (${payerTotal.toFixed(
            2
          )}) must equal total amount (${amt.toFixed(2)}).`
        );
        return;
      }
    }

    const customShares =
      splitType === "custom"
        ? ledger.members.map((m) => ({
            member_id: m.id,
            amount: Number(customAmounts[m.id] || "0"),
          }))
        : undefined;

    setSavingSplit(true);
    try {
      const isEdit = Boolean(editingSplitId);
      const res = await fetch(
        `/api/splits/groups/${ledger.group.id}/expenses`,
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(isEdit ? { split_id: editingSplitId } : {}),
            receipt_id:
              selectedReceiptId !== "none" ? selectedReceiptId : null,
            paid_by_member_id:
              payersPayload && payersPayload.length > 0
                ? [...payersPayload].sort((a, b) => b.amount - a.amount)[0]
                    .member_id
                : paidByMemberId,
            payers: payersPayload,
            description: description.trim(),
            expense_date: expenseDate,
            total_amount: amt,
            currency: expenseCurrency,
            split_type: splitType,
            participant_ids:
              splitType === "equal" ? equalParticipantIds : undefined,
            custom_shares: customShares,
          }),
        }
      );
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          payload.error ||
            (isEdit ? "Could not update split expense." : "Could not add split expense.")
        );
        return;
      }

      cancelEditSplit();
      await refreshGroupsAndLedger(ledger.group.id);
      setNotice(
        isEdit
          ? "Split expense updated and balances recalculated."
          : "Split expense added and balances recalculated."
      );
      router.refresh();
    } finally {
      setSavingSplit(false);
    }
  }

  async function handleRecordSettlement(
    fromMemberId: string,
    toMemberId: string,
    amount: number
  ) {
    if (!ledger) return;
    setBusyId(`${fromMemberId}-${toMemberId}`);
    setError(null);
    try {
      const res = await fetch(
        `/api/splits/groups/${ledger.group.id}/settlements`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            from_member_id: fromMemberId,
            to_member_id: toMemberId,
            amount,
          }),
        }
      );
      const payload = await res.json();
      if (!res.ok) {
        setError(payload.error || "Could not record settlement.");
        return;
      }
      await refreshGroupsAndLedger(ledger.group.id);
      setNotice("Settlement obligation recorded.");
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteSplit(splitId: string) {
    if (!ledger) return;
    setBusyId(splitId);
    try {
      const res = await fetch(
        `/api/splits/groups/${ledger.group.id}/expenses?splitId=${splitId}`,
        { method: "DELETE" }
      );
      if (res.ok) {
        await refreshGroupsAndLedger(ledger.group.id);
        router.refresh();
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteGroup(groupId: string) {
    if (!window.confirm("Delete this expense group and all its splits?")) return;
    setBusyId(groupId);
    try {
      const res = await fetch(`/api/splits/groups/${groupId}`, {
        method: "DELETE",
      });
      if (res.ok) {
        const remaining = groups.filter((g) => g.id !== groupId);
        const nextId = remaining[0]?.id ?? null;
        setSelectedGroupId(nextId);
        await refreshGroupsAndLedger(nextId);
        router.refresh();
      }
    } finally {
      setBusyId(null);
    }
  }

  const customSum = ledger
    ? ledger.members.reduce(
        (sum, m) => sum + (Number(customAmounts[m.id] || "0") || 0),
        0
      )
    : 0;

  const multiPayerSum = ledger
    ? ledger.members.reduce(
        (sum, m) => sum + (Number(multiPayerAmounts[m.id] || "0") || 0),
        0
      )
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
              Expense Splitting
            </h1>
            <Badge variant="lavender">Obligations Tracker</Badge>
          </div>
          <p className="mt-1 text-sm text-zinc-500">
            Split receipts equally or by custom shares, track balances, and
            simplify group settlements. (Tracks obligations only — no actual
            payments processed.)
          </p>
        </div>

        <Button
          type="button"
          size="sm"
          onClick={() => setShowNewGroup((v) => !v)}
        >
          <Plus className="h-4 w-4" />
          New group
        </Button>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Error</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {notice && (
        <Alert variant="success">
          <CheckCircle2 className="h-4 w-4" />
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}

      {showNewGroup && (
        <Card>
          <CardHeader>
            <CardTitle>Create Expense Group</CardTitle>
            <CardDescription>
              You are automatically added as the group owner. Add other
              participants separated by commas.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={handleCreateGroup}
              className="grid gap-4 sm:grid-cols-3"
            >
              <div className="space-y-1.5">
                <Label htmlFor="groupName">Group Name</Label>
                <Input
                  id="groupName"
                  placeholder="e.g. Goa Trip or Apartment"
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label>Group Currency</Label>
                <Select
                  value={newGroupCurrency}
                  onValueChange={setNewGroupCurrency}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SUPPORTED_CURRENCIES.map((c) => (
                      <SelectItem key={c.code} value={c.code}>
                        {c.code} ({c.symbol})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="participants">
                  Participants (comma-separated)
                </Label>
                <Input
                  id="participants"
                  placeholder="e.g. Riya, Kabir"
                  value={newParticipantsText}
                  onChange={(e) => setNewParticipantsText(e.target.value)}
                />
              </div>

              <div className="sm:col-span-3 flex gap-2">
                <Button type="submit" size="sm" disabled={creatingGroup}>
                  {creatingGroup ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Plus className="h-4 w-4" />
                  )}
                  Create group
                </Button>
                {groups.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowNewGroup(false)}
                  >
                    Cancel
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Group Selector */}
        <Card className="lg:col-span-4 h-fit">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Users className="h-4 w-4 text-[#6d28d9]" />
              Groups ({groups.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {groups.length === 0 ? (
              <p className="text-xs text-zinc-500">
                No groups yet. Create your first group above.
              </p>
            ) : (
              groups.map((g) => {
                const active = g.id === selectedGroupId;
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => handleSelectGroup(g.id)}
                    className={`w-full text-left rounded-xl border p-3.5 transition-all cursor-pointer ${
                      active
                        ? "border-[#ede9fe] bg-[#f5f3ff]/70"
                        : "border-zinc-200/80 bg-[#fcfcfd] hover:border-zinc-300"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm text-zinc-900">
                        {g.name}
                      </span>
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {g.default_currency}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs text-zinc-500 font-mono">
                      {g.member_count} member(s) · {g.split_count} split(s) ·{" "}
                      {formatCurrency(g.total_spend, g.default_currency)}
                    </p>
                  </button>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* Right: Active Group Ledger */}
        <div className="lg:col-span-8 space-y-6">
          {loadingLedger && !ledger ? (
            <Card className="p-10 text-center text-sm text-zinc-500">
              Loading group ledger...
            </Card>
          ) : !ledger ? (
            <Card className="p-10 text-center text-sm text-zinc-500">
              Select or create a group to manage shared expenses.
            </Card>
          ) : (
            <>
              {/* Group Overview & Participants */}
              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <div>
                    <CardTitle>{ledger.group.name}</CardTitle>
                    <CardDescription className="font-mono text-xs">
                      Total shared:{" "}
                      {formatCurrency(
                        ledger.totalGroupSpend,
                        ledger.group.default_currency
                      )}{" "}
                      · {ledger.members.length} participant(s)
                    </CardDescription>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="text-zinc-400 hover:text-red-600 hover:bg-red-50"
                    onClick={() => handleDeleteGroup(ledger.group.id)}
                    title="Delete group"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    {ledger.memberBalances.map((b) => {
                      const receives = b.netBalance > 0.009;
                      const owes = b.netBalance < -0.009;
                      return (
                        <div
                          key={b.memberId}
                          className="rounded-xl border border-zinc-200/80 bg-[#fcfcfd] p-3.5 text-xs space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-sm text-zinc-900">
                              {b.displayName}
                            </span>
                            <div className="flex items-center gap-1.5">
                              {receives ? (
                                <Badge variant="mint" className="font-mono">
                                  Receives{" "}
                                  {formatCurrency(
                                    b.netBalance,
                                    ledger.group.default_currency
                                  )}
                                </Badge>
                              ) : owes ? (
                                <Badge variant="peach" className="font-mono">
                                  Owes{" "}
                                  {formatCurrency(
                                    Math.abs(b.netBalance),
                                    ledger.group.default_currency
                                  )}
                                </Badge>
                              ) : (
                                <Badge variant="outline">Settled</Badge>
                              )}
                              {b.role !== "owner" && (
                                <button
                                  type="button"
                                  disabled={busyId === `member-${b.memberId}`}
                                  onClick={() =>
                                    handleRemoveMember(b.memberId, b.displayName)
                                  }
                                  title="Remove participant"
                                  className="rounded-md p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600 transition-colors cursor-pointer disabled:opacity-40"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="flex justify-between text-[11px] font-mono text-zinc-500">
                            <span>
                              Paid:{" "}
                              {formatCurrency(
                                b.totalPaid,
                                ledger.group.default_currency
                              )}
                            </span>
                            <span>
                              Share:{" "}
                              {formatCurrency(
                                b.totalShare,
                                ledger.group.default_currency
                              )}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Quick-add participant */}
                  <form
                    onSubmit={handleAddMember}
                    className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-zinc-100"
                  >
                    <Input
                      placeholder="Participant name"
                      value={memberName}
                      onChange={(e) => setMemberName(e.target.value)}
                      required
                      className="h-9 text-xs"
                    />
                    <Input
                      type="email"
                      placeholder="Email (optional)"
                      value={memberEmail}
                      onChange={(e) => setMemberEmail(e.target.value)}
                      className="h-9 text-xs"
                    />
                    <Button
                      type="submit"
                      variant="outline"
                      size="sm"
                      disabled={addingMember}
                      className="shrink-0"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      Add participant
                    </Button>
                  </form>
                </CardContent>
              </Card>

              {/* Suggested Settlements */}
              <Card>
                <CardHeader>
                  <CardTitle>Suggested Settlements</CardTitle>
                  <CardDescription>
                    Minimal transfers to settle all outstanding balances. No
                    real payments are executed.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  {ledger.suggestedSettlements.length === 0 ? (
                    <p className="text-xs text-zinc-500">
                      Everyone is settled up — no outstanding transfers.
                    </p>
                  ) : (
                    ledger.suggestedSettlements.map((s) => {
                      const key = `${s.fromMemberId}-${s.toMemberId}`;
                      return (
                        <div
                          key={key}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#dbeafe] bg-[#eff6ff]/60 px-4 py-3 text-xs"
                        >
                          <div className="flex flex-wrap items-center gap-2 font-medium text-zinc-900">
                            <span>{s.fromName}</span>
                            <ArrowRight className="h-3.5 w-3.5 text-[#1d4ed8]" />
                            <span>{s.toName}</span>
                            <span className="font-mono font-semibold text-[#1d4ed8] ml-1">
                              {formatCurrency(s.amount, s.currency)}
                            </span>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="bg-white shrink-0"
                            disabled={busyId === key}
                            onClick={() =>
                              handleRecordSettlement(
                                s.fromMemberId,
                                s.toMemberId,
                                s.amount
                              )
                            }
                          >
                            {busyId === key ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                            )}
                            Mark recorded
                          </Button>
                        </div>
                      );
                    })
                  )}
                </CardContent>
              </Card>

              {/* Add / Edit / Assign Split Expense */}
              <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-2">
                  <div>
                    <CardTitle>
                      {editingSplitId
                        ? "Edit Shared Expense"
                        : "Assign Receipt or Add Shared Expense"}
                    </CardTitle>
                    <CardDescription>
                      Link an existing receipt or enter a shared expense in{" "}
                      {ledger.group.default_currency} (other currencies
                      auto-convert).
                    </CardDescription>
                  </div>
                  {editingSplitId && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={cancelEditSplit}
                    >
                      <X className="h-4 w-4" />
                      Cancel edit
                    </Button>
                  )}
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleAddExpense} className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5 sm:col-span-2">
                        <Label>Assign from Uploaded Receipt (optional)</Label>
                        <Select
                          value={selectedReceiptId}
                          onValueChange={handleSelectReceipt}
                        >
                          <SelectTrigger className="text-xs">
                            <SelectValue placeholder="Choose a receipt or enter manually" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">
                              Manual expense (no linked receipt)
                            </SelectItem>
                            {assignableReceipts.map((r) => (
                              <SelectItem key={r.id} value={r.id}>
                                {r.merchant_name ?? r.file_name} ·{" "}
                                {r.total_amount !== null
                                  ? formatCurrency(
                                      r.total_amount,
                                      r.original_currency ?? "USD"
                                    )
                                  : "No total"}{" "}
                                ({r.transaction_date ?? "No date"})
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="splitDesc">Description</Label>
                        <Input
                          id="splitDesc"
                          placeholder="Dinner, Hotel, Groceries..."
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          required
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="splitDate">Date</Label>
                        <Input
                          id="splitDate"
                          type="date"
                          value={expenseDate}
                          onChange={(e) => setExpenseDate(e.target.value)}
                          required
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="splitAmount">Total Amount</Label>
                        <Input
                          id="splitAmount"
                          type="number"
                          step="0.01"
                          min="0.01"
                          placeholder="6000"
                          value={totalAmount}
                          onChange={(e) => setTotalAmount(e.target.value)}
                          required
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label>Currency</Label>
                        <Select
                          value={expenseCurrency}
                          onValueChange={setExpenseCurrency}
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {SUPPORTED_CURRENCIES.map((c) => (
                              <SelectItem key={c.code} value={c.code}>
                                {c.code} ({c.symbol})
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <Label>Who Paid</Label>
                          <button
                            type="button"
                            onClick={() =>
                              setPayerMode((prev) =>
                                prev === "single" ? "multiple" : "single"
                              )
                            }
                            className="text-[11px] font-medium text-[#1d4ed8] hover:underline cursor-pointer"
                          >
                            {payerMode === "single"
                              ? "Switch to multiple payers"
                              : "Switch to single payer"}
                          </button>
                        </div>
                        {payerMode === "single" ? (
                          <Select
                            value={paidByMemberId}
                            onValueChange={setPaidByMemberId}
                          >
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {ledger.members.map((m) => (
                                <SelectItem key={m.id} value={m.id}>
                                  {m.display_name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : (
                          <p className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-600 font-mono">
                            Multiple payers active ({multiPayerSum.toFixed(2)} /{" "}
                            {(Number(totalAmount) || 0).toFixed(2)})
                          </p>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <Label>Split Method</Label>
                        <Select
                          value={splitType}
                          onValueChange={(v) =>
                            setSplitType(v as "equal" | "custom")
                          }
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="equal">Equal split</SelectItem>
                            <SelectItem value="custom">Custom amounts</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    {payerMode === "multiple" && (
                      <div className="space-y-2 rounded-xl border border-zinc-200/70 bg-[#fcfcfd] p-3.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-zinc-700">
                            Amount Paid by Each Person ({expenseCurrency})
                          </span>
                          <span className="font-mono text-zinc-500">
                            Paid total: {multiPayerSum.toFixed(2)} /{" "}
                            {(Number(totalAmount) || 0).toFixed(2)}
                          </span>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {ledger.members.map((m) => (
                            <div
                              key={m.id}
                              className="flex items-center justify-between gap-2"
                            >
                              <span className="truncate text-zinc-700">
                                {m.display_name}
                              </span>
                              <Input
                                type="number"
                                step="0.01"
                                min="0"
                                placeholder="0.00"
                                value={multiPayerAmounts[m.id] ?? ""}
                                onChange={(e) =>
                                  setMultiPayerAmounts((prev) => ({
                                    ...prev,
                                    [m.id]: e.target.value,
                                  }))
                                }
                                className="h-8 w-28 font-mono text-xs"
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {splitType === "equal" ? (
                      <div className="space-y-2 rounded-xl border border-zinc-200/70 bg-[#fcfcfd] p-3.5 text-xs">
                        <p className="font-medium text-zinc-700">
                          Split equally between:
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {ledger.members.map((m) => {
                            const checked = equalParticipantIds.includes(m.id);
                            return (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() =>
                                  setEqualParticipantIds((prev) =>
                                    prev.includes(m.id)
                                      ? prev.filter((id) => id !== m.id)
                                      : [...prev, m.id]
                                  )
                                }
                                className={`rounded-full border px-3 py-1 transition-colors cursor-pointer ${
                                  checked
                                    ? "border-blue-300 bg-[#eff6ff] text-[#1d4ed8] font-medium"
                                    : "border-zinc-200 bg-white text-zinc-500"
                                }`}
                              >
                                {m.display_name}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2 rounded-xl border border-zinc-200/70 bg-[#fcfcfd] p-3.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-zinc-700">
                            Custom Share per Participant ({expenseCurrency})
                          </span>
                          <span className="font-mono text-zinc-500">
                            Allocated: {customSum.toFixed(2)} /{" "}
                            {(Number(totalAmount) || 0).toFixed(2)}
                          </span>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {ledger.members.map((m) => (
                            <div
                              key={m.id}
                              className="flex items-center justify-between gap-2"
                            >
                              <span className="truncate text-zinc-700">
                                {m.display_name}
                              </span>
                              <Input
                                type="number"
                                step="0.01"
                                min="0"
                                placeholder="0.00"
                                value={customAmounts[m.id] ?? ""}
                                onChange={(e) =>
                                  setCustomAmounts((prev) => ({
                                    ...prev,
                                    [m.id]: e.target.value,
                                  }))
                                }
                                className="h-8 w-28 font-mono text-xs"
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <Button type="submit" size="sm" disabled={savingSplit}>
                      {savingSplit ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : editingSplitId ? (
                        <Pencil className="h-4 w-4" />
                      ) : (
                        <Plus className="h-4 w-4" />
                      )}
                      {editingSplitId ? "Save expense changes" : "Add shared expense"}
                    </Button>
                  </form>
                </CardContent>
              </Card>

              {/* Split Expenses History */}
              <Card>
                <CardHeader>
                  <CardTitle>
                    Group Expenses ({ledger.splits.length})
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {ledger.splits.length === 0 ? (
                    <p className="text-xs text-zinc-500">
                      No expenses added to this group yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-zinc-100">
                      {ledger.splits.map((s) => (
                        <div
                          key={s.id}
                          className="flex items-center justify-between gap-3 py-3 text-xs"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-sm text-zinc-900">
                                {s.description}
                              </span>
                              <Badge variant="outline" className="text-[10px]">
                                {s.split_type}
                              </Badge>
                              {s.receipt_id && (
                                <Link
                                  href={`/receipts/${s.receipt_id}`}
                                  className="inline-flex items-center gap-1 text-[#1d4ed8] hover:underline"
                                >
                                  <ReceiptText className="h-3 w-3" />
                                  Receipt
                                </Link>
                              )}
                            </div>
                            <p className="font-mono text-zinc-500">
                              {s.expense_date} · Paid by {s.paid_by_name}
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="font-mono font-semibold text-sm text-zinc-900 mr-1.5">
                              {formatCurrency(s.total_amount, s.currency)}
                            </span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              title="Edit expense"
                              disabled={busyId === s.id}
                              className="text-zinc-400 hover:text-zinc-900"
                              onClick={() => startEditSplit(s)}
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              title="Delete expense"
                              disabled={busyId === s.id}
                              className="text-zinc-400 hover:text-red-600 hover:bg-red-50"
                              onClick={() => handleDeleteSplit(s.id)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
