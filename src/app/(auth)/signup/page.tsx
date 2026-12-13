import { isBackendConfigured } from "@/lib/env";
import { SignupForm } from "@/components/auth/signup-form";

export const dynamic = "force-dynamic";

export default function SignupPage() {
  return <SignupForm backendConfigured={isBackendConfigured()} />;
}
