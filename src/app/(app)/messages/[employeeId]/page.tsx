import { notFound } from "next/navigation";
import { requireOwner } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/mode";
import { LiveRefresh } from "@/components/live-refresh";
import { ChatThread } from "@/components/chat/chat-thread";
import { CHAT_PAGE, chatMissing, type ChatMessage } from "@/lib/chat";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("nav.messages")} · Binventory` };
}

/** Owner's conversation with one employee. */
export default async function EmployeeChatPage({ params }: { params: Promise<{ employeeId: string }> }) {
  const t = await getT();
  if (isDemoMode) return <p className="py-10 text-center text-muted-foreground">{t("chat.notInDemo")}</p>;
  const { employeeId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(employeeId)) notFound();
  const owner = await requireOwner();
  const supabase = await createClient();
  const [{ data: person }, { data, error }] = await Promise.all([
    supabase.from("profiles").select("id, full_name, role, active").eq("id", employeeId).maybeSingle(),
    supabase.from("chat_messages").select("id, employee_id, sender_id, body, created_at, read_at")
      .eq("employee_id", employeeId).order("created_at", { ascending: false }).limit(CHAT_PAGE),
  ]);
  if (!person || person.role !== "employee") notFound();
  if (error) {
    if (chatMissing(error)) {
      return <p className="py-10 text-center text-muted-foreground">{t("chat.needsUpdate")}</p>;
    }
    throw new Error("Could not load messages");
  }
  return (
    <>
      <ChatThread
        employeeId={employeeId} meId={owner.id} backHref="/messages"
        title={person.full_name} subtitle={person.active ? t("common.employee") : t("employees.inactive")} otherName={person.full_name}
        messages={((data ?? []) as ChatMessage[]).reverse()} canSend={person.active}
      />
      <LiveRefresh tables={["chat_messages"]} />
    </>
  );
}
