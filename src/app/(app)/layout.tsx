import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { isBackendConfigured } from "@/lib/env";
import { AppShell } from "@/components/layout/app-shell";

export const dynamic = "force-dynamic";

export default async function ProtectedAppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!isBackendConfigured()) {
    redirect("/login?setup=required");
  }

  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }

  return (
    <AppShell profile={user.profile} userEmail={user.email}>
      {children}
    </AppShell>
  );
}
