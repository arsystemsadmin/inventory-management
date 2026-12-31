import { requireProfile } from "@/lib/auth";
import { assertLoaded, loadFailed } from "@/lib/load-error";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/mode";
import { LiveRefresh } from "@/components/live-refresh";
import { ChatInbox } from "@/components/chat/chat-inbox";
import { ChatThread } from "@/components/chat/chat-thread";
import { CHAT_PAGE, chatMissing, type ChatMessage, type ChatThreadRow } from "@/lib/chat";
import { getT } from "@/i18n/server";
import { DemoUnavailable, NoteText } from "@/components/demo-unavailable";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("nav.messages")} · Binventory` };
}

export default async function MessagesPage() {
  if (isDemoMode) return <DemoUnavailable k="chat.notInDemo" />;
  const profile = await requireProfile();
  const supabase = await createClient();

  if (profile.role === "owner") {
    const { data, error } = await supabase.rpc("chat_threads");
    if (chatMissing(error)) return <NoteText k="chat.needsUpdate" />;
    if (error) loadFailed("messages", error);
    return (
      <>
        <ChatInbox threads={(data ?? []) as ChatThreadRow[]} meId={profile.id} />
        <LiveRefresh tables={["chat_messages"]} />
      </>
    );
  }

  // Employees have one conversation: with the owner.
  const [{ data, error }, bizRes] = await Promise.all([
    supabase.from("chat_messages").select("id, employee_id, sender_id, body, created_at, read_at")
      .eq("employee_id", profile.id).order("created_at", { ascending: false }).limit(CHAT_PAGE),
    supabase.from("businesses").select("name").eq("id", profile.business_id).maybeSingle(),
  ]);
  if (chatMissing(error)) return <NoteText k="chat.needsUpdate" />;
  if (error) loadFailed("messages", error);
  assertLoaded("messages", bizRes);
  const biz = bizRes.data;
  return (
    <>
      <ChatThread
        employeeId={profile.id} meId={profile.id}
        title={biz?.name} titleKey="common.owner" subtitleKey="chat.withOwner" otherNameKey="common.owner"
        messages={((data ?? []) as ChatMessage[]).reverse()} canSend
      />
      <LiveRefresh tables={["chat_messages"]} />
    </>
  );
}
