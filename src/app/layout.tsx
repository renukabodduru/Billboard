import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "LedgerLens — AI Receipt Intelligence & Expense Management",
    template: "%s | LedgerLens",
  },
  description:
    "Extract receipt line items with AI, convert historical currencies, enforce spending policies, split group expenses, and export audit-ready reports.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full bg-[#fcfcfd] text-[#111827] flex flex-col selection:bg-[#dbeafe] selection:text-[#1e3a8a]">
        {children}
      </body>
    </html>
  );
}
