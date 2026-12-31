"use client";

import { useStockT } from "@/lib/stock-words";
import { useMemo } from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ItemThumb } from "@/components/inventory/item-thumb";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/lib/format";
import { categoryKey, categoryLabel, shortTagLabel, tagGroupOf, tagGroups, tagKey } from "@/lib/tags";
import { AGE_BANDS, ageBand, daysOut, REPORT_PERIODS, storeModule, type AgeBand, type ReportPeriod } from "@/lib/store-modules";
import { useStoreType } from "@/lib/active-store";
import { useLang, useT } from "@/i18n/client";
import type { Item } from "@/lib/types";
import { AGE_STYLE } from "./age-style";

export type ReportSale = {
  item_id: string; created_at: string; total_cents: number; quantity: number;
  /** Pre-aggregated weighted days-on-rack (migration 40); absent on raw rows. */
  day_sum?: number; day_n?: number;
};
export { REPORT_PERIODS, type ReportPeriod } from "@/lib/store-modules";

type Row = { key: string; label: string; n: number; cents: number; days: number; dayCount: number };

/**
 * Owner report for stores of one-off pieces: what sells and how fast, how
 * much of what you had has sold, and what has been waiting too long.
 */
export function RackReport({ items, sales, period, asOf }: {
  /** Pieces in the chosen store(s), removed ones excluded. */
  items: Item[];
  /** Sales in the period (not voided). */
  sales: ReportSale[];
  period: ReportPeriod;
  asOf: string;
}) {
  const t = useT();
  const st = useStockT();
  const lang = useLang();
  const type = useStoreType();
  const mod = storeModule(type);
  const now = Date.parse(asOf);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const stats = useMemo(() => {
    const units = sales.reduce((n, s) => n + s.quantity, 0);
    const cents = sales.reduce((n, s) => n + s.total_cents, 0);
    let daySum = 0, dayN = 0;
    for (const s of sales) {
      if (s.day_sum != null && s.day_n != null) { daySum += s.day_sum; dayN += s.day_n; continue; }
      const d = daysOut(byId.get(s.item_id)?.created_at, Date.parse(s.created_at));
      if (d !== null) { daySum += d * s.quantity; dayN += s.quantity; }
    }
    const onRack = items.filter((i) => i.quantity > 0);
    const rackUnits = onRack.reduce((n, i) => n + i.quantity, 0);
    const since = now - period * 86_400_000;
    const added = items.filter((i) => i.created_at && Date.parse(i.created_at) >= since).length;
    return {
      units, cents,
      avgCents: units ? Math.round(cents / units) : 0,
      avgDays: dayN ? Math.round(daySum / dayN) : null,
      sellThrough: units + rackUnits ? Math.round((units / (units + rackUnits)) * 100) : 0,
      added,
      onRack,
      rackUnits,
      rackCents: onRack.reduce((n, i) => n + i.price_cents * i.quantity, 0),
    };
  }, [sales, items, byId, now, period]);

  const aging = useMemo(() => {
    const m = new Map<AgeBand, { n: number; cents: number }>(AGE_BANDS.map((b) => [b.band, { n: 0, cents: 0 }]));
    for (const i of stats.onRack) {
      const d = daysOut(i.created_at, now);
      if (d === null) continue;
      const e = m.get(ageBand(d))!;
      e.n += i.quantity; e.cents += i.price_cents * i.quantity;
    }
    return AGE_BANDS.map((b) => ({ band: b.band, ...m.get(b.band)! }));
  }, [stats.onRack, now]);

  // Sales grouped by category and by each headline tag group (size, era…).
  const sections = useMemo(() => {
    const groups = tagGroups(type);
    const keys = ["category", ...new Set([...mod.filterGroups, ...mod.cardGroups])];
    return keys.map((g) => {
      const rows = new Map<string, Row>();
      for (const s of sales) {
        const item = byId.get(s.item_id);
        if (!item) continue;
        const labels: { key: string; label: string }[] = g === "category"
          ? (item.category ? [{ key: categoryKey(item.category), label: categoryLabel(item.category, lang) }] : [])
          : (item.tags ?? []).filter((tg) => tagGroupOf(tg) === g).map((tg) => ({ key: tagKey(tg), label: shortTagLabel(tg, lang) }));
        const d = daysOut(item.created_at, Date.parse(s.created_at));
        for (const l of labels) {
          const r = rows.get(l.key) ?? { ...l, n: 0, cents: 0, days: 0, dayCount: 0 };
          r.n += s.quantity; r.cents += s.total_cents;
          if (s.day_sum != null && s.day_n != null) { r.days += s.day_sum; r.dayCount += s.day_n; }
          else if (d !== null) { r.days += d * s.quantity; r.dayCount += s.quantity; }
          rows.set(l.key, r);
        }
      }
      const title = g === "category" ? t("reports.category") : groups.find((x) => x.key === g)?.[lang] ?? g;
      return { key: g, title, rows: [...rows.values()].sort((a, b) => b.cents - a.cents).slice(0, 8) };
    }).filter((s) => s.rows.length > 0);
  }, [sales, byId, type, mod.filterGroups, mod.cardGroups, lang, t]);

  const waiting = useMemo(
    () => [...stats.onRack].sort((a, b) => (Date.parse(a.created_at ?? "") || 0) - (Date.parse(b.created_at ?? "") || 0)).slice(0, 8),
    [stats.onRack],
  );

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t("reports.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("reports.hint")}</p>
        </div>
        <nav className="flex rounded-lg bg-muted p-1 text-sm font-medium" aria-label={t("reports.period")}>
          {REPORT_PERIODS.map((p) => (
            <Link key={p} href={`/reports?days=${p}`} aria-current={p === period ? "page" : undefined}
              className={cn("rounded-md px-3 py-1.5", p === period ? "bg-brand-pale font-medium" : "text-muted-foreground")}>
              {t(`reports.last${p}` as never)}
            </Link>
          ))}
        </nav>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4" data-testid="report-kpis">
        <Kpi label={t("reports.revenue")} value={formatMoney(stats.cents)} sub={t("reports.soldCount", { count: stats.units })} />
        <Kpi label={t("reports.avgPrice")} value={stats.units ? formatMoney(stats.avgCents) : "—"} />
        <Kpi label={t("reports.avgDays")} value={stats.avgDays === null ? "—" : String(stats.avgDays)} sub={t("reports.avgDaysHint")} />
        <Kpi label={t("reports.sellThrough")} value={`${stats.sellThrough}%`} sub={t("reports.sellThroughHint")} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{st("reports.onRack")}: {t("reports.pieces", { count: stats.rackUnits })}</CardTitle>
          <CardDescription>{t("reports.rackValue", { value: formatMoney(stats.rackCents) })} · {t("reports.added")}: {stats.added}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2">
          <span className="text-sm font-medium">{t("reports.aging")}</span>
          <AgingBar rows={aging} />
          <ul className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
            {aging.map((a) => (
              <li key={a.band} className="flex items-center gap-2">
                <span className={cn("size-3 shrink-0 rounded-full", AGE_STYLE[a.band])} />
                <span className="min-w-0">
                  <span className="block text-muted-foreground">{t(`reports.${a.band}` as never)}</span>
                  <span className="font-medium">{t("reports.pieces", { count: a.n })}</span> · {formatMoney(a.cents)}
                </span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("reports.whatSells")}</CardTitle>
          <CardDescription>{t("reports.whatSellsHint")}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 md:grid-cols-2">
          {sections.length === 0 ? <p className="text-sm text-muted-foreground">{t("reports.noSales")}</p> : sections.map((sec) => {
            const max = Math.max(...sec.rows.map((r) => r.cents), 1);
            return (
              <section key={sec.key} className="grid gap-1.5" aria-label={sec.title}>
                <h3 className="text-sm font-semibold">{sec.title}</h3>
                <ul className="grid gap-1.5">
                  {sec.rows.map((r) => (
                    <li key={r.key} className="grid gap-0.5 text-sm">
                      <span className="flex items-baseline justify-between gap-2">
                        <bdi className="truncate font-medium">{r.label}</bdi>
                        <span className="shrink-0 tabular-nums">{formatMoney(r.cents)}</span>
                      </span>
                      <span className="h-1.5 overflow-hidden rounded-full bg-muted">
                        <span className="block h-full rounded-full bg-primary" style={{ width: `${(r.cents / max) * 100}%` }} />
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {t("reports.soldCount", { count: r.n })}{r.dayCount ? ` · ${t("reports.daysAvg", { count: Math.round(r.days / r.dayCount) })}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-start justify-between gap-2">
          <div className="grid gap-1.5">
            <CardTitle>{t("reports.waiting")}</CardTitle>
            <CardDescription>{t("reports.waitingHint")}</CardDescription>
          </div>
          <Link href="/inventory" className="shrink-0 text-sm underline">{t("reports.openRack")}</Link>
        </CardHeader>
        <CardContent>
          {waiting.length === 0 ? <p className="text-sm text-muted-foreground">{t("reports.none")}</p> : (
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {waiting.map((i) => {
                const d = daysOut(i.created_at, now);
                return (
                  <li key={i.id} className="overflow-hidden rounded-lg border">
                    <div className="relative">
                      <ItemThumb path={i.image_path} alt={i.name} className="aspect-square w-full rounded-none border-0" />
                      {d !== null && (
                        <span className={cn("absolute top-1 start-1 rounded-sm px-2 py-0.5 text-xs font-semibold", AGE_STYLE[ageBand(d)])}>
                          {st("rack.days", { count: d })}
                        </span>
                      )}
                    </div>
                    <div className="flex items-baseline justify-between gap-1 p-1.5 text-sm">
                      <bdi className="truncate text-muted-foreground">{i.name}</bdi>
                      <span className="shrink-0 font-semibold">{formatMoney(i.price_cents)}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="grid content-start gap-0.5 rounded-lg border p-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-2xl font-semibold tabular-nums">{value}</span>
      {sub && <span className="text-xs leading-tight text-muted-foreground">{sub}</span>}
    </div>
  );
}

function AgingBar({ rows }: { rows: { band: AgeBand; n: number }[] }) {
  const total = rows.reduce((n, r) => n + r.n, 0);
  if (!total) return <div className="h-3 rounded-full bg-muted" />;
  return (
    <div className="flex h-3 overflow-hidden rounded-full bg-muted" aria-hidden>
      {rows.filter((r) => r.n > 0).map((r) => (
        <span key={r.band} className={cn("h-full", AGE_STYLE[r.band])} style={{ width: `${(r.n / total) * 100}%` }} />
      ))}
    </div>
  );
}
