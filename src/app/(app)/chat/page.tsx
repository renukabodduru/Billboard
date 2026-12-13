import { getCurrentUser } from "@/lib/auth";
import { SpendingChat } from "@/components/chat/spending-chat";

export const dynamic = "force-dynamic";

export default async function ChatPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  return (
    <SpendingChat
      reportingCurrency={user.profile.preferred_currency || "USD"}
    />
  );
}
