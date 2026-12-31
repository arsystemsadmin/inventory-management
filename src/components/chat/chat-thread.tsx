"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, CheckCheck, SendHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { sendChatMessage, markChatRead } from "@/app/actions/chat";
import { safeAction } from "@/lib/safe-call";
import { CHAT_MAX, type ChatMessage } from "@/lib/chat";
import { cn } from "@/lib/utils";
import { useLocale, useT } from "@/i18n/client";

const send = safeAction("sendChatMessage", sendChatMessage);
const markRead = safeAction("markChatRead", markChatRead);

type Pending = { key: string; body: string; failed?: string };

/** One conversation between the owner and an employee. */
export function ChatThread({
  employeeId, meId, title, titleKey, subtitle, subtitleKey, messages, canSend, backHref, otherName, otherNameKey,
}: {
  employeeId: string; meId: string;
  /** Literal title, or titleKey for a translated one that flips with EN/HE. */
  title?: string; titleKey?: string;
  subtitle?: string; subtitleKey?: string;
  messages: ChatMessage[]; canSend: boolean; backHref?: string;
  /** Shown on the other side's bubbles' accessible label. */
  otherName?: string; otherNameKey?: string;
}) {
  const t = useT();
  const tr = t as unknown as (key: string) => string;
  title = title ?? (titleKey ? tr(titleKey) : "");
  subtitle = subtitle ?? (subtitleKey ? tr(subtitleKey) : undefined);
  otherName = otherName ?? (otherNameKey ? tr(otherNameKey) : "");
  const locale = useLocale();
  const router = useRouter();
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<Pending[]>([]);
  // Messages this tab sent that the server list doesn't include yet.
  const [sent, setSent] = useState<ChatMessage[]>([]);
  const end = useRef<HTMLDivElement | null>(null);
  const box = useRef<HTMLTextAreaElement | null>(null);

  const all = useMemo(() => {
    const ids = new Set(messages.map((m) => m.id));
    return [...messages, ...sent.filter((m) => !ids.has(m.id))].sort((a, b) => a.created_at.localeCompare(b.created_at));
  }, [messages, sent]);

  // Mark the other side's messages read while this conversation is on screen.
  const unreadFromThem = messages.some((m) => m.sender_id !== meId && !m.read_at);
  useEffect(() => {
    if (!unreadFromThem) return;
    const run = () => {
      if (document.visibilityState !== "visible") return;
      markRead({ employeeId }).then((r) => { if (r.ok) router.refresh(); });
    };
    run();
    document.addEventListener("visibilitychange", run);
    return () => document.removeEventListener("visibilitychange", run);
  }, [unreadFromThem, employeeId, router]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [all.length, pending.length]);

  const submit = async (body: string, key = crypto.randomUUID()) => {
    const text = body.trim();
    if (!text) return;
    setPending((p) => [...p.filter((x) => x.key !== key), { key, body: text }]);
    const r = await send({ employeeId, body: text });
    if (r.ok && r.data) {
      setSent((s) => [...s, r.data!]);
      setPending((p) => p.filter((x) => x.key !== key));
      // No refresh: the sent message is already on screen from the action
      // response, and its realtime echo is suppressed as an own mutation.
    } else {
      setPending((p) => p.map((x) => (x.key === key ? { ...x, failed: r.ok ? t("errors.generic") : r.error } : x)));
    }
  };

  const onSend = () => {
    const text = draft;
    if (!text.trim()) return;
    setDraft("");
    box.current?.focus();
    void submit(text);
  };

  const dayKey = (iso: string) => new Date(iso).toDateString();
  const dayLabel = (iso: string) => {
    const d = new Date(iso);
    const today = new Date();
    const yesterday = new Date(); yesterday.setDate(today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return t("chat.today");
    if (d.toDateString() === yesterday.toDateString()) return t("chat.yesterday");
    return d.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
  };
  const time = (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const lastMine = [...all].reverse().find((m) => m.sender_id === meId);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col">
      <div className="flex items-center gap-2 border-b pb-3">
        {backHref && (
          <Button asChild variant="ghost" size="icon" aria-label={t("chat.back")}>
            <Link href={backHref}><ArrowLeft className="rtl:rotate-180" /></Link>
          </Button>
        )}
        <div className="min-w-0">
          <h1 className="truncate text-lg font-semibold"><bdi>{title}</bdi></h1>
          {subtitle && <p className="truncate text-xs text-muted-foreground">{subtitle}</p>}
        </div>
      </div>

      <div className="flex min-h-[40vh] flex-col gap-1.5 py-4" aria-live="polite">
        {all.length === 0 && pending.length === 0 && (
          <p className="m-auto max-w-xs text-center text-sm text-muted-foreground">{t("chat.empty")}</p>
        )}
        {all.map((m, i) => {
          const mine = m.sender_id === meId;
          const newDay = i === 0 || dayKey(all[i - 1].created_at) !== dayKey(m.created_at);
          return (
            <div key={m.id} className="contents">
              {newDay && (
                <div className="my-2 self-center rounded-md bg-muted px-3 py-0.5 text-xs text-muted-foreground" suppressHydrationWarning>
                  {dayLabel(m.created_at)}
                </div>
              )}
              <div
                className={cn(
                  "max-w-[85%] rounded-lg px-3 py-2 text-[15px]",
                  mine ? "self-end rounded-ee-sm bg-primary text-primary-foreground" : "self-start rounded-es-sm border bg-card",
                )}
                aria-label={mine ? undefined : otherName}
              >
                <p dir="auto" className="whitespace-pre-wrap break-words">{m.body}</p>
                <div className={cn("mt-0.5 flex items-center justify-end gap-1 text-xs", mine ? "text-primary-foreground/70" : "text-muted-foreground")}>
                  <span suppressHydrationWarning>{time(m.created_at)}</span>
                  {mine && (m.read_at
                    ? <CheckCheck className="size-3.5" aria-label={t("chat.seen")} />
                    : <Check className="size-3.5" aria-label={t("chat.sent")} />)}
                </div>
              </div>
              {mine && m.id === lastMine?.id && m.read_at && (
                <span className="self-end text-xs text-muted-foreground" suppressHydrationWarning>
                  {t("chat.seenAt", { time: time(m.read_at) })}
                </span>
              )}
            </div>
          );
        })}
        {pending.map((p) => (
          <div key={p.key} className="flex max-w-[85%] flex-col items-end self-end">
            <div className={cn("rounded-lg rounded-ee-sm px-3 py-2 text-[15px]", p.failed ? "border border-destructive bg-destructive/5" : "bg-primary/60 text-primary-foreground")}>
              <p dir="auto" className="whitespace-pre-wrap break-words">{p.body}</p>
            </div>
            {p.failed ? (
              <span className="mt-0.5 text-xs text-destructive">
                {p.failed}{" "}
                <button type="button" className="font-medium underline" onClick={() => void submit(p.body, p.key)}>{t("chat.retry")}</button>
              </span>
            ) : <span className="mt-0.5 text-xs text-muted-foreground">{t("chat.sending")}</span>}
          </div>
        ))}
        <div ref={end} />
      </div>

      {canSend ? (
        <form
          className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 flex items-end gap-2 rounded-lg border bg-card p-2 md:bottom-4"
          onSubmit={(e) => { e.preventDefault(); onSend(); }}
        >
          <label htmlFor="chat-message" className="sr-only">{t("chat.placeholder")}</label>
          <textarea
            id="chat-message"
            ref={box}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends on a computer keyboard; Shift+Enter adds a line. Phones use the button.
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) {
                e.preventDefault();
                onSend();
              }
            }}
            rows={1}
            maxLength={CHAT_MAX}
            dir="auto"
            placeholder={t("chat.placeholder")}
            className="field-sizing-content max-h-40 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 text-base outline-none"
          />
          <Button type="submit" size="icon" className="size-10 shrink-0 rounded-full" disabled={!draft.trim()} aria-label={t("chat.send")}>
            <SendHorizontal className="rtl:rotate-180" />
          </Button>
        </form>
      ) : (
        <p className="rounded-lg border bg-muted/40 p-3 text-center text-sm text-muted-foreground">{t("chat.inactive")}</p>
      )}
    </div>
  );
}
