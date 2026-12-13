import { Badge } from "@/components/ui/badge";
import type { ReceiptStatus } from "@/types/database";

const STATUS_META: Record<
  ReceiptStatus,
  { label: string; variant: "mint" | "peach" | "danger" | "blue" | "default" }
> = {
  pending: { label: "Pending", variant: "default" },
  processing: { label: "Processing", variant: "blue" },
  processed: { label: "Processed", variant: "mint" },
  needs_review: { label: "Needs review", variant: "peach" },
  failed: { label: "Failed", variant: "danger" },
};

export function ReceiptStatusBadge({ status }: { status: ReceiptStatus }) {
  const meta = STATUS_META[status] ?? { label: status, variant: "default" };
  return <Badge variant={meta.variant}>{meta.label}</Badge>;
}

export function ConfidencePill({
  score,
}: {
  score: number | null | undefined;
}) {
  if (score === null || score === undefined) {
    return (
      <span className="font-mono text-[11px] text-zinc-400">n/a</span>
    );
  }
  const pct = Math.round(score * 100);
  const color =
    score >= 0.9
      ? "bg-[#ecfdf5] text-[#047857] border-[#d1fae5]"
      : score >= 0.7
        ? "bg-[#eff6ff] text-[#1d4ed8] border-[#dbeafe]"
        : "bg-[#fff7ed] text-[#c2410c] border-[#ffedd5]";

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums ${color}`}
    >
      {pct}%
    </span>
  );
}
