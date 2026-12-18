import { addDays } from "@/lib/dates";
import { SALES_RANGES, type SalesRange } from "@/lib/sales-range";
import type { Item, Sale } from "@/lib/types";

/** Which sales to look at: the last shift, the last closed day, a sales range, or picked dates. */
export type SoldPeriod = "shift" | "closed" | SalesRange | "custom";
export const SOLD_PERIODS: SoldPeriod[] = ["shift", "closed", ...(Object.keys(SALES_RANGES) as SalesRange[]), "custom"];

export function parseSoldPeriod(p?: string): SoldPeriod {
  return (p && (SOLD_PERIODS as string[]).includes(p) ? p : "shift") as SoldPeriod;
}

/** The time span looked at, per store (store_id null = every store). */
export type SoldWindow = { store_id: string | null; from: string; to: string; /** Shift still going. */ open?: boolean };

/** "YYYY-MM-DD" today in a timezone. */
export function ymdIn(timeZone: string, d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** The moment a day starts in a timezone (midnight there), as a Date. */
export function dayStart(ymd: string, timeZone: string) {
  const guess = new Date(`${ymd}T00:00:00Z`);
  // Shift by the zone's offset; repeat once for days where the offset changes.
  let at = guess.getTime();
  for (let i = 0; i < 2; i++) at = guess.getTime() - offsetMs(new Date(at), timeZone);
  return new Date(at);
}
function offsetMs(d: Date, timeZone: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(d).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return asUtc - Math.floor(d.getTime() / 1000) * 1000;
}

/** Window for a sales range or picked dates (inclusive days), in the business timezone. */
export function dayWindow(period: SoldPeriod, timeZone: string, now: Date, from?: string, to?: string) {
  const today = ymdIn(timeZone, now);
  if (period === "custom") {
    const a = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : today;
    const b = to && /^\d{4}-\d{2}-\d{2}$/.test(to) && to >= a ? to : a;
    return { from: dayStart(a, timeZone).toISOString(), to: dayStart(addDays(b, 1), timeZone).toISOString() };
  }
  const n = SALES_RANGES[period as SalesRange] ?? 1;
  return { from: dayStart(addDays(today, -(n - 1)), timeZone).toISOString(), to: now.toISOString() };
}

type Entry = { store_id: string; clock_in: string; clock_out: string | null };

/**
 * Each store's last shift: from the latest clock-in, widened to everyone
 * whose time overlaps it, until the last of them clocked out (or now).
 */
export function lastShiftWindows(entries: Entry[], now: Date): SoldWindow[] {
  const nowIso = now.toISOString();
  const byStore = new Map<string, Entry[]>();
  for (const e of entries) byStore.set(e.store_id, [...(byStore.get(e.store_id) ?? []), e]);
  const out: SoldWindow[] = [];
  for (const [store_id, list] of byStore) {
    const sorted = [...list].sort((a, b) => b.clock_in.localeCompare(a.clock_in));
    let from = sorted[0].clock_in;
    let to = sorted[0].clock_out ?? nowIso;
    for (let changed = true; changed;) {
      changed = false;
      for (const e of sorted) {
        const end = e.clock_out ?? nowIso;
        if (e.clock_in < to && end > from && (e.clock_in < from || end > to)) {
          if (e.clock_in < from) from = e.clock_in;
          if (end > to) to = end;
          changed = true;
        }
      }
    }
    out.push({ store_id, from, to, open: to === nowIso });
  }
  return out;
}

/** Each store's last closed day (Z report), as a whole day in the business timezone. */
export function closedDayWindows(closings: { store_id: string; day: string }[], timeZone: string): SoldWindow[] {
  const last = new Map<string, string>();
  for (const c of closings) if (!last.has(c.store_id) || c.day > last.get(c.store_id)!) last.set(c.store_id, c.day);
  return [...last].map(([store_id, day]) => ({
    store_id, from: dayStart(day, timeZone).toISOString(), to: dayStart(addDays(day, 1), timeZone).toISOString(),
  }));
}

export function inWindows(s: { store_id: string; created_at: string }, windows: SoldWindow[]) {
  return windows.some((w) => (!w.store_id || w.store_id === s.store_id) && s.created_at >= w.from && s.created_at < w.to);
}

/** One variation sold in the period, with how it stands now. */
export type SoldLine = {
  item_id: string; store_id: string; name: string; size: string | null; color: string | null;
  sold: number; revenue: number; sales: number;
  /** The variation now (missing if it was deleted). */
  item?: Item;
  needsRestock: boolean;
  /** Replace what sold, and at least enough to get back above the alert level. */
  suggested: number;
};

export function soldLines(sales: Sale[], items: Item[]): SoldLine[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const lines = new Map<string, SoldLine>();
  for (const s of sales) {
    if (s.voided_at) continue;
    const key = `${s.store_id}:${s.item_id}`;
    const l = lines.get(key) ?? {
      item_id: s.item_id, store_id: s.store_id, name: byId.get(s.item_id)?.name ?? s.item_name,
      size: s.size, color: s.color, sold: 0, revenue: 0, sales: 0, item: byId.get(s.item_id), needsRestock: false, suggested: 0,
    };
    l.sold += s.quantity;
    l.revenue += s.total_cents;
    l.sales += 1;
    lines.set(key, l);
  }
  for (const l of lines.values()) {
    const i = l.item;
    l.needsRestock = !!i && !i.archived && i.stock_status !== "OK";
    l.suggested = l.needsRestock && i ? Math.max(l.sold, i.low_stock_threshold - i.quantity + 1, 1) : 0;
  }
  return [...lines.values()];
}
