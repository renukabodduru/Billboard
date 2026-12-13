import { getCurrentUser } from "@/lib/auth";
import { getAppUrl } from "@/lib/env";
import { SettingsForm } from "@/components/settings/settings-form";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  let domain = "inbound.ledgerlens.local";
  try {
    domain = new URL(getAppUrl()).hostname;
  } catch {
    domain = "inbound.ledgerlens.local";
  }

  const telegramBotConfigured = Boolean(
    process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_WEBHOOK_SECRET
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
          Workspace Settings
        </h1>
        <p className="mt-1 text-sm text-zinc-500">
          Manage your profile, reporting currency, monthly budget, and verified
          email &amp; Telegram submission channels.
        </p>
      </div>

      <SettingsForm
        initialProfile={user.profile}
        userEmail={user.email}
        userId={user.id}
        inboundEmailDomain={domain}
        telegramBotConfigured={telegramBotConfigured}
      />
    </div>
  );
}
