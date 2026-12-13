import { Suspense } from "react";
import { isBackendConfigured } from "@/lib/env";
import { LoginForm } from "@/components/auth/login-form";
import { Card } from "@/components/ui/card";

export const dynamic = "force-dynamic";

export default function LoginPage() {
  const configured = isBackendConfigured();
  return (
    <Suspense
      fallback={
        <Card className="p-8 text-center text-sm text-zinc-500">
          Loading sign-in...
        </Card>
      }
    >
      <LoginForm backendConfigured={configured} />
    </Suspense>
  );
}
