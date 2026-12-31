"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { formatMoney, isolate, variantLabel } from "@/lib/format";
import { clientLang, tClient } from "@/i18n/client";
import { isDemoMode } from "@/lib/mode";
import { ownMutationRecent } from "@/lib/refresh-discipline";
import { patchCatalogRow } from "@/lib/catalog-cache";

type Table = "sales" | "items" | "time_entries" | "approval_requests" | "stores" | "payment_events" | "payment_requests" | "receipts" | "store_closings" | "sale_refunds" | "chat_messages";

type Sub = {
  tables: Table[];
  intervalMs?: number;
  toastSales: boolean;
  currentUserId?: string;
  refresh: () => void;
};

/**
 * Single realtime/polling discipline (BIN-03). However many LiveRefresh
 * instances a screen mounts (app layout x2 + page), there is ONE Supabase
 * channel over the union of their tables (chat separate, see below), ONE
 * debounce, ONE interval and
 * ONE visibility listener, so a change re-renders the route once, not
 * three times. Realtime applies RLS per subscriber, so users only receive
 * events for rows they can read.
 *
 * Refresh rules:
 * - Realtime event: one debounced refresh, at most one per 1.5s, and none
 *   for the echo of an own mutation (see refresh-discipline).
 * - Tab visible again: refresh only if it was hidden 30s+ (stale), never
 *   for a quick app switch while data is fresh.
 * - intervalMs (live pay): one timer at the smallest requested interval,
 *   skipped while the tab is hidden.
 */
const subs = new Set<Sub>();
let supabase: ReturnType<typeof createClient> | null = null;
// Two channel slots: chat_messages stays separate so a database without
// the chat table can't break live updates for everything else.
const channels = new Map<string, ReturnType<ReturnType<typeof createClient>["channel"]>>();
const channelKeys = new Map<string, string>();
let authReady: Promise<void> | null = null;
let debounce: ReturnType<typeof setTimeout> | null = null;
let rebuildTimer: ReturnType<typeof setTimeout> | null = null;
let intervalTimer: ReturnType<typeof setInterval> | null = null;
let intervalMsCurrent = 0;
let hiddenAt = 0;
let lastRefreshAt = 0;

function doRefresh() {
  const sub = subs.values().next().value as Sub | undefined;
  if (!sub) return;
  lastRefreshAt = Date.now();
  sub.refresh();
}

function scheduleRefresh() {
  if (debounce) clearTimeout(debounce);
  const wait = Math.max(300, lastRefreshAt + 1500 - Date.now());
  debounce = setTimeout(() => { debounce = null; doRefresh(); }, wait);
}

function onEvent(table: Table, payload: { eventType: string; new: Record<string, unknown>; old?: Record<string, unknown> }) {
  // Catalog row patch (BIN-10): screens holding catalog state update the
  // changed row in place; the debounced refresh below still reconciles
  // server-rendered parts, but no screen refetches the whole catalog.
  if (table === "items") {
    if (payload.eventType === "DELETE") patchCatalogRow({}, payload.old?.id as string | undefined);
    else if (payload.new?.id) patchCatalogRow(payload.new);
  }
  if (table === "sales" && payload.eventType === "INSERT") {
    const s = payload.new as unknown as { item_name: string; size: string | null; color: string | null; quantity: number; total_cents: number; sold_by: string };
    // Toast once, if any mounted screen asked for sale toasts and it wasn't us.
    const wants = [...subs].some((sub) => sub.toastSales && s.sold_by !== sub.currentUserId);
    if (wants) {
      const v = variantLabel(s.size, s.color, clientLang());
      toast.info(tClient("toasts.newSale", { label: `${s.quantity} × ${isolate(s.item_name)}${v ? ` (${v})` : ""}` }), {
        description: formatMoney(s.total_cents),
      });
    }
  }
  // The echo of an own write: the action response / explicit refresh
  // already updated the screen, so this event buys nothing.
  if (ownMutationRecent()) return;
  scheduleRefresh();
}

function syncChannelSlot(slot: string, tables: Table[]) {
  if (!supabase) supabase = createClient();
  const key = tables.join(",");
  if (key === channelKeys.get(slot)) return;
  const old = channels.get(slot);
  if (old) { void supabase.removeChannel(old); channels.delete(slot); }
  channelKeys.set(slot, key);
  if (!tables.length) return;
  let ch = supabase.channel(`live:${slot}:${key}`);
  for (const table of tables) {
    ch = ch.on("postgres_changes", { event: "*", schema: "public", table }, (payload) =>
      onEvent(table, payload as { eventType: string; new: Record<string, unknown>; old?: Record<string, unknown> }));
  }
  channels.set(slot, ch);
  // Realtime needs the user's JWT to evaluate RLS; set it once.
  if (!authReady) {
    authReady = supabase.auth.getSession().then(({ data }) => {
      if (data.session) supabase!.realtime.setAuth(data.session.access_token);
    }).catch(() => {
      // Live updates are a nice-to-have: if they can't start, the page still
      // works (it also refreshes when the phone wakes up after a while).
    });
  }
  void authReady.then(() => { if (channels.get(slot) === ch) ch.subscribe(); });
}

function syncChannel() {
  const all = [...new Set([...subs].flatMap((s) => s.tables))].sort();
  syncChannelSlot("main", all.filter((t) => t !== "chat_messages"));
  syncChannelSlot("chat", all.filter((t) => t === "chat_messages"));
}

function syncInterval() {
  const wanted = Math.min(...[...subs].map((s) => s.intervalMs ?? Infinity));
  const next = Number.isFinite(wanted) ? wanted : 0;
  if (next === intervalMsCurrent) return;
  intervalMsCurrent = next;
  if (intervalTimer) { clearInterval(intervalTimer); intervalTimer = null; }
  if (next) {
    intervalTimer = setInterval(() => {
      if (document.visibilityState === "visible") doRefresh();
    }, next);
  }
}

function onVisibility() {
  if (document.visibilityState === "hidden") {
    hiddenAt = Date.now();
  } else if (hiddenAt && Date.now() - hiddenAt >= 30_000) {
    // Away long enough that realtime may have missed changes: catch up once.
    hiddenAt = 0;
    scheduleRefresh();
  } else {
    hiddenAt = 0;
  }
}

function sync() {
  // Coalesce mount/unmount bursts during navigation into one channel rebuild.
  if (rebuildTimer) clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(() => {
    rebuildTimer = null;
    syncChannel();
    syncInterval();
    if (!subs.size) {
      document.removeEventListener("visibilitychange", onVisibility);
      if (debounce) { clearTimeout(debounce); debounce = null; }
    }
  }, 50);
}

export function LiveRefresh({
  tables,
  intervalMs,
  toastSales = false,
  currentUserId,
}: {
  tables: Table[];
  intervalMs?: number;
  toastSales?: boolean;
  currentUserId?: string;
}) {
  const router = useRouter();
  const key = tables.join(",");

  useEffect(() => {
    if (isDemoMode) return; // demo data is local and reactive; no realtime
    const sub: Sub = {
      tables: key.split(",") as Table[],
      intervalMs,
      toastSales,
      currentUserId,
      refresh: () => router.refresh(),
    };
    if (!subs.size) document.addEventListener("visibilitychange", onVisibility);
    subs.add(sub);
    sync();
    return () => {
      subs.delete(sub);
      sync();
    };
  }, [key, intervalMs, toastSales, currentUserId, router]);

  return null;
}
