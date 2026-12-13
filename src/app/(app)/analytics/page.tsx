import { getCurrentUser } from "@/lib/auth";
import { getExpenseAnalytics } from "@/lib/analytics/queries";
import { AnalyticsDashboard } from "@/components/analytics/analytics-dashboard";

export const dynamic = "force-dynamic";

export default async function AnalyticsPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  const initialData = await getExpenseAnalytics(
    user.id,
    user.profile.preferred_currency || "USD",
    user.profile.monthly_budget,
    {}
  );

  return <AnalyticsDashboard initialData={initialData} />;
}
