import { notFound } from "next/navigation";
import { assertLoaded, loadFailed } from "@/lib/load-error";
import { requireOwner } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/mode";
import { LiveRefresh } from "@/components/live-refresh";
import { ChatThread } from "@/components/chat/chat-thread";
import { CHAT_PAGE, chatMissing, type ChatMessage } from "@/lib/chat";
import { getT } from "@/i18n/server";
import { DemoUnavailable, NoteText } from "@/components/demo-unavailable";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("nav.messages")} · Binventory` };
}

/** Owner's conversation with one employee. */
export default async function EmployeeChatPage({ params }: { params: Promise<{ employeeId: string }> }) {
  if (isDemoMode) return <DemoUnavailable k="chat.notInDemo" />;
  const { employeeId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(employeeId)) notFound();
  const owner = await requireOwner();
  const supabase = await createClient();
  const [personRes, { data, error }] = await Promise.all([
    supabase.from("profiles").select("id, full_name, role, active").eq("id", employeeId).maybeSingle(),
    supabase.from("chat_messages").select("id, employee_id, sender_id, body, created_at, read_at")
      .eq("employee_id", employeeId).order("created_at", { ascending: false }).limit(CHAT_PAGE),
  ]);
  assertLoaded("messages", personRes);
  const person = personRes.data;
  if (!person || person.role !== "employee") notFound();
  if (error) {
    if (chatMissing(error)) {
      return <NoteText k="chat.needsUpdate" />;
    }
    loadFailed("messages", error);
  }
  return (
    <>
      <ChatThread
        employeeId={employeeId} meId={owner.id} backHref="/messages"
        title={person.full_name} subtitleKey={person.active ? "common.employee" : "employees.inactive"} otherName={person.full_name}
        messages={((data ?? []) as ChatMessage[]).reverse()} canSend={person.active}
      />
      <LiveRefresh tables={["chat_messages"]} />
    </>
  );
}
