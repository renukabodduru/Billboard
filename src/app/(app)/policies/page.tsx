import { getCurrentUser } from "@/lib/auth";
import { listPoliciesAndViolations } from "@/app/api/policies/route";
import { PoliciesWorkspace } from "@/components/policies/policies-workspace";

export const dynamic = "force-dynamic";

export default async function PoliciesPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  const data = await listPoliciesAndViolations(user.id);

  return (
    <PoliciesWorkspace
      initialPolicies={data.policies}
      initialViolations={data.violations}
      defaultCurrency={user.profile.preferred_currency || "USD"}
    />
  );
}
