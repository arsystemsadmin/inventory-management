import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/mode";
import { LiveRefresh } from "@/components/live-refresh";
import { ChatInbox } from "@/components/chat/chat-inbox";
import { ChatThread } from "@/components/chat/chat-thread";
import { CHAT_PAGE, chatMissing, type ChatMessage, type ChatThreadRow } from "@/lib/chat";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("nav.messages")} · Binventory` };
}

export default async function MessagesPage() {
  const t = await getT();
  if (isDemoMode) return <p className="py-10 text-center text-muted-foreground">{t("chat.notInDemo")}</p>;
  const profile = await requireProfile();
  const supabase = await createClient();

  if (profile.role === "owner") {
    const { data, error } = await supabase.rpc("chat_threads");
    if (chatMissing(error)) return <p className="py-10 text-center text-muted-foreground">{t("chat.needsUpdate")}</p>;
    if (error) throw new Error("Could not load messages");
    return (
      <>
        <ChatInbox threads={(data ?? []) as ChatThreadRow[]} meId={profile.id} />
        <LiveRefresh tables={["chat_messages"]} />
      </>
    );
  }

  // Employees have one conversation: with the owner.
  const [{ data, error }, { data: biz }] = await Promise.all([
    supabase.from("chat_messages").select("id, employee_id, sender_id, body, created_at, read_at")
      .eq("employee_id", profile.id).order("created_at", { ascending: false }).limit(CHAT_PAGE),
    supabase.from("businesses").select("name").eq("id", profile.business_id).maybeSingle(),
  ]);
  if (chatMissing(error)) return <p className="py-10 text-center text-muted-foreground">{t("chat.needsUpdate")}</p>;
  if (error) throw new Error("Could not load messages");
  return (
    <>
      <ChatThread
        employeeId={profile.id} meId={profile.id}
        title={biz?.name ?? t("common.owner")} subtitle={t("chat.withOwner")} otherName={t("common.owner")}
        messages={((data ?? []) as ChatMessage[]).reverse()} canSend
      />
      <LiveRefresh tables={["chat_messages"]} />
    </>
  );
}
