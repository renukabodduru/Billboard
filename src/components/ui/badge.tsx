import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors",
  {
    variants: {
      variant: {
        default: "border-zinc-200 bg-zinc-100 text-zinc-800",
        blue: "border-[#dbeafe] bg-[#eff6ff] text-[#1d4ed8]",
        lavender: "border-[#ede9fe] bg-[#f5f3ff] text-[#6d28d9]",
        mint: "border-[#d1fae5] bg-[#ecfdf5] text-[#047857]",
        peach: "border-[#ffedd5] bg-[#fff7ed] text-[#c2410c]",
        danger: "border-red-200 bg-red-50 text-red-700",
        outline: "border-zinc-200 bg-white text-zinc-600",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export { Badge, badgeVariants };
