import { getCurrentUser } from "@/lib/auth";
import { fetchReportDataset } from "@/lib/reports/export";
import { ReportsWorkspace } from "@/components/reports/reports-workspace";

export const dynamic = "force-dynamic";

export default async function ReportsPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  const initialDataset = await fetchReportDataset(
    user.id,
    user.profile.preferred_currency || "USD",
    {}
  );

  return <ReportsWorkspace initialDataset={initialDataset} />;
}
