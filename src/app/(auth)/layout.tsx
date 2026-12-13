import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Logo } from "@/components/brand/logo";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-[#fcfcfd] soft-grid-bg flex flex-col justify-between px-4 py-8 sm:px-6 lg:px-8">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between">
        <Logo href="/" />
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-900 transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to home
        </Link>
      </header>

      <main className="mx-auto my-8 w-full max-w-[440px]">{children}</main>

      <footer className="mx-auto w-full max-w-5xl text-center text-xs text-zinc-400">
        Encrypted HTTP-only sessions backed by Neon PostgreSQL &amp; Row Level Security.
      </footer>
    </div>
  );
}
