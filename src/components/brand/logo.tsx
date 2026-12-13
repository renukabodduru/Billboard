import Link from "next/link";
import { ReceiptText } from "lucide-react";
import { cn } from "@/lib/utils";

interface LogoProps {
  href?: string;
  className?: string;
  compact?: boolean;
}

export function Logo({ href = "/", className, compact = false }: LogoProps) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex items-center gap-2.5 font-semibold tracking-tight text-zinc-900 transition-opacity hover:opacity-85",
        className
      )}
    >
      <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#eff6ff] via-[#f5f3ff] to-[#ecfdf5] border border-zinc-200/80 shadow-2xs">
        <ReceiptText className="h-4 w-4 text-zinc-800" />
      </span>
      {!compact && (
        <span className="text-base font-semibold tracking-tight">
          Ledger<span className="text-zinc-500 font-medium">Lens</span>
        </span>
      )}
    </Link>
  );
}
