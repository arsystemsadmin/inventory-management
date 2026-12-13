"use client";

import Link from "next/link";
import { MessageCircle } from "lucide-react";
import type { ChatThreadRow } from "@/lib/chat";
import { cn } from "@/lib/utils";
import { useLocale, useT } from "@/i18n/client";

/** Owner's list of conversations, one per employee. */
export function ChatInbox({ threads, meId }: { threads: ChatThreadRow[]; meId: string }) {
  const t = useT();
  const locale = useLocale();
  const when = (iso: string) => {
    const d = new Date(iso);
    return d.toDateString() === new Date().toDateString()
      ? d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      : d.toLocaleDateString(locale, { day: "numeric", month: "short" });
  };

  return (
    <div className="mx-auto grid w-full max-w-2xl gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t("nav.messages")}</h1>
        <p className="text-sm text-muted-foreground">{t("chat.inboxNote")}</p>
      </div>
      {threads.length === 0 ? (
        <div className="grid justify-items-center gap-2 rounded-lg border p-8 text-center text-sm text-muted-foreground">
          <MessageCircle className="size-8" />
          {t("chat.noEmployees")}
        </div>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {threads.map((th) => (
            <li key={th.employee_id}>
              <Link href={`/messages/${th.employee_id}`} className="flex items-center gap-3 px-3 py-3 hover:bg-muted/50">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold" aria-hidden>
                  {th.full_name.trim().charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className={cn("truncate", th.unread ? "font-semibold" : "font-medium")}>
                      <bdi>{th.full_name}</bdi>
                      {!th.active && <span className="ms-2 text-xs font-normal text-muted-foreground">{t("employees.inactive")}</span>}
                    </span>
                    {th.last_at && <span className="shrink-0 text-xs text-muted-foreground" suppressHydrationWarning>{when(th.last_at)}</span>}
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <p className={cn("truncate text-sm", th.unread ? "text-foreground" : "text-muted-foreground")}>
                      {th.last_body
                        ? <>{th.last_sender_id === meId && <span>{t("chat.you")}: </span>}<bdi>{th.last_body}</bdi></>
                        : t("chat.startConversation")}
                    </p>
                    {th.unread > 0 && (
                      <span className="min-w-5 shrink-0 rounded-full bg-red-600 px-1.5 text-center text-xs leading-5 text-white">{th.unread}</span>
                    )}
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
