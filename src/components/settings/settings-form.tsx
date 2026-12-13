"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  Mail,
  MessageCircle,
  RefreshCw,
  Save,
  ShieldCheck,
  Unlink,
  Upload,
} from "lucide-react";
import { SUPPORTED_CURRENCIES } from "@/lib/utils";
import type { Profile } from "@/types/database";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";

interface SettingsFormProps {
  initialProfile: Profile | null;
  userEmail: string;
  userId: string;
  inboundEmailDomain: string;
  telegramBotConfigured: boolean;
}

export function SettingsForm({
  initialProfile,
  userEmail,
  userId,
  inboundEmailDomain,
  telegramBotConfigured,
}: SettingsFormProps) {
  const router = useRouter();
  const emlInputRef = useRef<HTMLInputElement | null>(null);

  const [profile, setProfile] = useState<Profile | null>(initialProfile);
  const [fullName, setFullName] = useState(initialProfile?.full_name ?? "");
  const [preferredCurrency, setPreferredCurrency] = useState(
    initialProfile?.preferred_currency ?? "USD"
  );
  const [monthlyBudget, setMonthlyBudget] = useState(
    initialProfile?.monthly_budget !== null &&
      initialProfile?.monthly_budget !== undefined
      ? String(initialProfile.monthly_budget)
      : ""
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  const [channelBusy, setChannelBusy] = useState<string | null>(null);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [telegramCode, setTelegramCode] = useState<{
    code: string;
    expiresAt: string;
  } | null>(
    initialProfile?.telegram_link_code && initialProfile.telegram_link_expires_at
      ? {
          code: initialProfile.telegram_link_code,
          expiresAt: initialProfile.telegram_link_expires_at,
        }
      : null
  );
  const [emlStatus, setEmlStatus] = useState<string | null>(null);

  const forwardingAddress = profile?.email_submission_token
    ? `receipts+${profile.email_submission_token}@${inboundEmailDomain}`
    : "";

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSavedMessage(null);
    setSaving(true);

    const parsedBudget =
      monthlyBudget.trim() === "" ? null : Number(monthlyBudget);
    if (
      parsedBudget !== null &&
      (Number.isNaN(parsedBudget) || parsedBudget < 0)
    ) {
      setError("Monthly budget must be a non-negative number.");
      setSaving(false);
      return;
    }

    try {
      const response = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: fullName.trim() || undefined,
          preferred_currency: preferredCurrency,
          monthly_budget: parsedBudget,
        }),
      });

      const payload = await response.json();
      if (!response.ok) {
        setError(payload.error || "Failed to save settings.");
        setSaving(false);
        return;
      }

      if (payload.profile) setProfile(payload.profile);
      const suffix = payload.reconversion
        ? ` Reconverted ${payload.reconversion.converted} of ${payload.reconversion.total} receipt(s) to ${preferredCurrency}.`
        : "";
      setSavedMessage(
        `Your profile and reporting currency settings have been saved.${suffix}`
      );
      setSaving(false);
      router.refresh();
    } catch {
      setError("Network error while updating preferences.");
      setSaving(false);
    }
  }

  async function handleEmailAction(action: "verify" | "disable" | "rotate") {
    setChannelBusy(`email-${action}`);
    setError(null);
    try {
      const res = await fetch("/api/integrations/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const payload = await res.json();
      if (!res.ok) {
        setError(payload.error || "Could not update email channel.");
        return;
      }
      setProfile(payload.profile);
      router.refresh();
    } finally {
      setChannelBusy(null);
    }
  }

  async function handleEmlUpload(file: File) {
    setChannelBusy("eml-upload");
    setError(null);
    setEmlStatus(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/integrations/email/ingest-eml", {
        method: "POST",
        body: formData,
      });
      const payload = await res.json();
      if (!res.ok) {
        setError(payload.error || "Could not process .eml file.");
        return;
      }
      setEmlStatus(
        `Processed ${payload.processed} attachment(s) from "${
          payload.subject || file.name
        }".`
      );
      router.refresh();
    } finally {
      setChannelBusy(null);
    }
  }

  async function handleGenerateTelegramCode() {
    setChannelBusy("tg-generate");
    setError(null);
    try {
      const res = await fetch("/api/integrations/telegram", {
        method: "POST",
      });
      const payload = await res.json();
      if (!res.ok) {
        setError(payload.error || "Could not generate Telegram link code.");
        return;
      }
      setTelegramCode({ code: payload.code, expiresAt: payload.expiresAt });
    } finally {
      setChannelBusy(null);
    }
  }

  async function handleUnlinkTelegram() {
    setChannelBusy("tg-unlink");
    setError(null);
    try {
      const res = await fetch("/api/integrations/telegram", {
        method: "DELETE",
      });
      if (res.ok) {
        setProfile((prev) =>
          prev
            ? {
                ...prev,
                telegram_chat_id: null,
                telegram_username: null,
              }
            : prev
        );
        setTelegramCode(null);
        router.refresh();
      }
    } finally {
      setChannelBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Action failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {savedMessage && (
        <Alert variant="success">
          <CheckCircle2 className="h-4 w-4" />
          <AlertTitle>Preferences updated</AlertTitle>
          <AlertDescription>{savedMessage}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Profile &amp; Currency Preferences</CardTitle>
          <CardDescription>
            Choose your default reporting currency for historical FX conversions
            and analytics dashboards.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="space-y-4 max-w-lg">
            <div className="space-y-1.5">
              <Label htmlFor="email">Account Email</Label>
              <Input
                id="email"
                value={userEmail}
                disabled
                className="bg-zinc-50"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="fullName">Full Name</Label>
              <Input
                id="fullName"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Your display name"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="preferredCurrency">
                Preferred Reporting Currency
              </Label>
              <Select
                value={preferredCurrency}
                onValueChange={setPreferredCurrency}
              >
                <SelectTrigger id="preferredCurrency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SUPPORTED_CURRENCIES.map((curr) => (
                    <SelectItem key={curr.code} value={curr.code}>
                      <span className="font-mono text-xs mr-2 text-zinc-500">
                        {curr.code}
                      </span>
                      {curr.name} ({curr.symbol})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="monthlyBudget">
                Monthly Target Budget ({preferredCurrency})
              </Label>
              <Input
                id="monthlyBudget"
                type="number"
                step="0.01"
                min="0"
                placeholder="Optional (e.g. 2500)"
                value={monthlyBudget}
                onChange={(e) => setMonthlyBudget(e.target.value)}
              />
            </div>

            <Button type="submit" disabled={saving}>
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Save className="h-4 w-4" />
                  Save preferences
                </>
              )}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Email Receipt Submission */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-[#1d4ed8]" />
              <CardTitle>Email Receipt Submission</CardTitle>
            </div>
            <Badge
              variant={profile?.email_submission_verified ? "mint" : "peach"}
            >
              {profile?.email_submission_verified
                ? "Verified & Active"
                : "Verification Required"}
            </Badge>
          </div>
          <CardDescription>
            Forward receipts from your verified account email ({userEmail}) to
            your personal tokenized address. Unverified senders are rejected.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-[#fcfcfd] p-3.5">
            <div className="min-w-0">
              <p className="font-medium text-zinc-800">
                Dedicated Forwarding Address
              </p>
              <code className="mt-1 block truncate font-mono text-[11px] text-zinc-600">
                {forwardingAddress}
              </code>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  void navigator.clipboard.writeText(forwardingAddress);
                  setCopiedEmail(true);
                  setTimeout(() => setCopiedEmail(false), 1500);
                }}
              >
                {copiedEmail ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                Copy
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={channelBusy !== null}
                onClick={() => handleEmailAction("rotate")}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Rotate token
              </Button>
              {profile?.email_submission_verified ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={channelBusy !== null}
                  onClick={() => handleEmailAction("disable")}
                >
                  Disable
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  disabled={channelBusy !== null}
                  onClick={() => handleEmailAction("verify")}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Verify &amp; Enable
                </Button>
              )}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-dashed border-zinc-200 bg-white p-3.5">
            <div>
              <p className="font-medium text-zinc-800">
                Process a Forwarded Email File (.eml)
              </p>
              <p className="text-zinc-500">
                Upload an exported <code>.eml</code> message to extract and
                process its receipt attachments immediately.
              </p>
            </div>
            <input
              ref={emlInputRef}
              type="file"
              accept=".eml,message/rfc822"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  void handleEmlUpload(file);
                  e.target.value = "";
                }
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={
                !profile?.email_submission_verified || channelBusy !== null
              }
              onClick={() => emlInputRef.current?.click()}
            >
              {channelBusy === "eml-upload" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              Upload .eml
            </Button>
          </div>

          {emlStatus && (
            <Alert variant="success">
              <CheckCircle2 className="h-4 w-4" />
              <AlertDescription>
                {emlStatus}{" "}
                <Link href="/receipts" className="underline font-medium">
                  View in Receipts
                </Link>
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      {/* Telegram Bot Receipt Submission */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MessageCircle className="h-4 w-4 text-[#6d28d9]" />
              <CardTitle>Telegram Bot Submission</CardTitle>
            </div>
            <Badge variant={profile?.telegram_chat_id ? "mint" : "outline"}>
              {profile?.telegram_chat_id
                ? `Linked${
                    profile.telegram_username
                      ? ` (@${profile.telegram_username})`
                      : ""
                  }`
                : "Not Linked"}
            </Badge>
          </div>
          <CardDescription>
            Send receipt photos or PDFs to your Telegram bot and receive instant
            extraction summaries. Requires one-time verification code linking.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          {!telegramBotConfigured && (
            <Alert variant="warning">
              <AlertCircle className="h-4 w-4" />
              <AlertTitle>Telegram webhook secrets not set</AlertTitle>
              <AlertDescription>
                Configure <code>TELEGRAM_BOT_TOKEN</code> and{" "}
                <code>TELEGRAM_WEBHOOK_SECRET</code> in <code>.env.local</code>{" "}
                to activate live Telegram webhook delivery.
              </AlertDescription>
            </Alert>
          )}

          {profile?.telegram_chat_id ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#d1fae5] bg-[#ecfdf5]/50 p-3.5">
              <div>
                <p className="font-medium text-emerald-950">
                  Telegram account verified (Chat ID:{" "}
                  <span className="font-mono">{profile.telegram_chat_id}</span>)
                </p>
                <p className="text-emerald-800">
                  Any receipt image or PDF sent from this verified chat is
                  automatically extracted and checked against your policies.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={channelBusy !== null}
                onClick={handleUnlinkTelegram}
                className="bg-white shrink-0"
              >
                <Unlink className="h-3.5 w-3.5" />
                Unlink Telegram
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-[#fcfcfd] p-3.5">
                <div>
                  <p className="font-medium text-zinc-800">
                    Link via One-Time Verification Code
                  </p>
                  <p className="text-zinc-500">
                    Codes expire after 10 minutes and bind to your verified
                    Telegram Chat ID.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={channelBusy !== null}
                  onClick={handleGenerateTelegramCode}
                >
                  {channelBusy === "tg-generate" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <KeyRound className="h-3.5 w-3.5" />
                  )}
                  Generate link code
                </Button>
              </div>

              {telegramCode && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#ede9fe] bg-[#f5f3ff]/70 p-3.5">
                  <div>
                    <p className="font-medium text-[#6d28d9]">
                      Send this command to your LedgerLens Telegram bot:
                    </p>
                    <code className="mt-1 block font-mono text-sm font-semibold text-zinc-900">
                      /link {telegramCode.code}
                    </code>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="bg-white shrink-0"
                    onClick={() => {
                      void navigator.clipboard.writeText(
                        `/link ${telegramCode.code}`
                      );
                      setCopiedCode(true);
                      setTimeout(() => setCopiedCode(false), 1500);
                    }}
                  >
                    {copiedCode ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    Copy command
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-zinc-200/70 bg-[#fcfcfd] p-3.5">
            <div>
              <p className="font-medium text-zinc-800">Authenticated User ID</p>
              <p className="text-zinc-500">
                Used by PostgreSQL RLS policies and private Storage paths.
              </p>
            </div>
            <code className="rounded-lg bg-zinc-100 px-2.5 py-1 font-mono text-[11px] text-zinc-700">
              {userId}
            </code>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
