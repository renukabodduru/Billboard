import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-200 focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 cursor-pointer",
  {
    variants: {
      variant: {
        default:
          "bg-zinc-900 text-white shadow-xs hover:bg-zinc-800 active:scale-[0.99]",
        destructive:
          "bg-red-50 text-red-700 border border-red-200 hover:bg-red-100",
        outline:
          "border border-zinc-200 bg-white text-zinc-800 shadow-2xs hover:bg-zinc-50 hover:border-zinc-300",
        secondary:
          "bg-zinc-100 text-zinc-900 hover:bg-zinc-200/70",
        ghost:
          "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900",
        link: "text-blue-700 underline-offset-4 hover:underline",
        pastelBlue:
          "bg-[#eff6ff] text-[#1d4ed8] border border-[#dbeafe] hover:bg-[#dbeafe]/70",
        pastelMint:
          "bg-[#ecfdf5] text-[#047857] border border-[#d1fae5] hover:bg-[#d1fae5]/70",
        pastelLavender:
          "bg-[#f5f3ff] text-[#6d28d9] border border-[#ede9fe] hover:bg-[#ede9fe]/70",
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-8.5 rounded-lg px-3 text-xs",
        lg: "h-11 rounded-xl px-6 text-sm",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants };
