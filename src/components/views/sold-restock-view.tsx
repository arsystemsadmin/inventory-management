"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, FileDown, PackagePlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { StockBadge } from "@/components/stock-badge";
import { QuantityDialog } from "@/components/inventory/quantity-dialog";
import { ExportDialog, type ExportGroup } from "@/components/export/export-dialog";
import { exportReport, fileName, type Cell, type Report } from "@/lib/export/report";
import { formatMoney, STOCK_ORDER } from "@/lib/format";
import { productHref } from "@/lib/product-links";
import { useLoadingWhile } from "@/lib/nav-progress";
import { SOLD_PERIODS, soldLines, type SoldLine, type SoldPeriod, type SoldWindow } from "@/lib/sold-restock";
import { cn } from "@/lib/utils";
import type { Item, Sale } from "@/lib/types";
import { useLang, useLocale, useT } from "@/i18n/client";
import { useNames } from "@/lib/use-names";

type Show = "all" | "restock";
const money = (cents: number): Cell => ({ text: formatMoney(cents), csv: (cents / 100).toFixed(2) });

/**
 * What sold in a period (last shift, last closed day, a range or picked
 * dates), how much of each variation is left, and what to restock.
 */
export function SoldRestockView({ sales, items, stores, store, period, windows, timeZone, from, to, isOwner }: {
  sales: Sale[]; items: Item[];
  stores: { id: string; name: string; inventory_locked_at?: string | null }[];
  store?: string; period: SoldPeriod;
  /** The time looked at, per store (store_id null = every store). */
  windows: SoldWindow[];
  timeZone: string; from?: string; to?: string; isOwner: boolean;
}) {
  const t = useT();
  const lang = useLang();
  const locale = useLocale();
  const names = useNames();
  const router = useRouter();
  const [reloading, startReload] = useTransition();
  useLoadingWhile(reloading);
  const [chosen, setChosen] = useState<{ store?: string; period?: SoldPeriod }>({});
  const shownPeriod = reloading && chosen.period ? chosen.period : period;
  const shownStore = reloading && chosen.store !== undefined ? chosen.store : store ?? "";
  const storeName = useMemo(() => new Map(stores.map((s) => [s.id, s.name])), [stores]);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
  const [dates, setDates] = useState({ from: from ?? today, to: to ?? from ?? today });

  const go = (patch: { store?: string; period?: SoldPeriod; from?: string; to?: string }) => {
    setChosen(patch);
    const m = { store: store ?? "", period, ...patch };
    const p = new URLSearchParams({ store: m.store, period: m.period });
    if (m.period === "custom") { p.set("from", patch.from ?? dates.from); p.set("to", patch.to ?? dates.to); }
    startReload(() => router.push(`/sales/restock?${p}`));
  };

  const lines = useMemo(() => soldLines(sales, items), [sales, items]);
  const needCount = lines.filter((l) => l.needsRestock).length;
  const [showPicked, setShow] = useState<Show | null>(null);
  const show: Show = showPicked ?? (needCount ? "restock" : "all");
  const shown = show === "restock" ? lines.filter((l) => l.needsRestock) : lines;
  const variation = (l: { size: string | null; color: string | null }) => names.variant(l.size, l.color) || t("common.standard");
  const manyStores = new Set(lines.map((l) => l.store_id)).size > 1;

  const order = (a: SoldLine, b: SoldLine) =>
    (storeName.get(a.store_id) ?? "").localeCompare(storeName.get(b.store_id) ?? "", lang)
    || a.name.localeCompare(b.name, lang)
    || Number(b.needsRestock) - Number(a.needsRestock)
    || (a.item && b.item ? STOCK_ORDER[a.item.stock_status] - STOCK_ORDER[b.item.stock_status] : 0)
    || variation(a).localeCompare(variation(b), lang);

  // Store → product → variations.
  const sections = useMemo(() => {
    const out: { store_id: string; products: { name: string; lines: SoldLine[] }[] }[] = [];
    for (const l of [...shown].sort(order)) {
      let s = out.at(-1);
      if (!s || s.store_id !== l.store_id) out.push(s = { store_id: l.store_id, products: [] });
      let p = s.products.at(-1);
      if (!p || p.name !== l.name) s.products.push(p = { name: l.name, lines: [] });
      p.lines.push(l);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, storeName, lang, names]);

  const fmt = (iso: string, withTime: boolean) => new Date(iso).toLocaleString(locale, {
    timeZone, hourCycle: "h23", weekday: "short", day: "numeric", month: "short",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
  const ymd = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(iso));
  const windowText = (w: SoldWindow) => {
    if (period === "shift") {
      const end = w.open ? t("soldRestock.now")
        : ymd(w.to) === ymd(w.from) ? new Date(w.to).toLocaleTimeString(locale, { timeZone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" })
        : fmt(w.to, true);
      return `${fmt(w.from, true)} – ${end}`;
    }
    const last = new Date(new Date(w.to).getTime() - 1).toISOString();
    if (period === "closed" || ymd(w.from) === ymd(last)) return fmt(w.from, false);
    return `${fmt(w.from, false)} – ${fmt(last, false)}`;
  };
  const periodLabel = (p: SoldPeriod) => p === "shift" || p === "closed" || p === "custom" ? t(`soldRestock.period_${p}`) : t(`sales.range_${p}`);
  const scope = shownStore ? storeName.get(shownStore) ?? "" : t("common.allStores");
  const windowsText = windows.map((w) => (w.store_id && !store && windows.length > 1 ? `${storeName.get(w.store_id) ?? ""}: ` : "") + windowText(w));

  const units = lines.reduce((n, l) => n + l.sold, 0);
  const revenue = lines.reduce((n, l) => n + l.revenue, 0);
  const missing = period === "shift" ? t("soldRestock.noShift") : period === "closed" ? t("soldRestock.noClosed") : null;

  // Restock right from here.
  const [settingQty, setSettingQty] = useState<Item | null>(null);
  const locked = (sid: string) => !isOwner && !!stores.find((s) => s.id === sid)?.inventory_locked_at;

  // Export: the lines shown, for the variations picked.
  const [exporting, setExporting] = useState(false);
  const keyOf = (l: SoldLine) => `${l.store_id}:${l.item_id}`;
  const groups = useMemo<ExportGroup[]>(() => {
    const byName = new Map<string, SoldLine[]>();
    for (const l of shown) byName.set(l.name, [...(byName.get(l.name) ?? []), l]);
    return [...byName.entries()].sort(([a], [b]) => a.localeCompare(b, lang)).map(([name, ls]) => ({
      key: name, label: name,
      sub: [t("soldRestock.sold", { count: ls.reduce((n, l) => n + l.sold, 0) }),
        ls.some((l) => l.needsRestock) ? t("soldRestock.restockCount", { count: ls.filter((l) => l.needsRestock).length }) : null].filter(Boolean).join(" · "),
      options: ls.sort(order).map((l) => ({
        id: keyOf(l), label: variation(l),
        sub: [t("soldRestock.sold", { count: l.sold }), l.item ? t("common.left", { count: l.item.quantity }) : t("soldRestock.gone"),
          manyStores ? storeName.get(l.store_id) : null].filter(Boolean).join(" · "),
      })),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, lang, t, names, manyStores, storeName]);

  // Columns that can go into the file; the default set is what's needed to restock.
  const num = (n: number | null | undefined): Cell => (n == null ? { text: "—", csv: "" } : { text: String(n), csv: n });
  const FIELDS: { key: string; on?: boolean; column: Report["columns"][number]; cell: (l: SoldLine) => Cell }[] = [
    { key: "store", column: { label: t("export.f.store"), width: 1.2 }, cell: (l) => storeName.get(l.store_id) ?? "" },
    { key: "name", on: true, column: { label: t("export.f.name"), width: 1.8 }, cell: (l) => l.name },
    { key: "variation", on: true, column: { label: t("export.f.variation"), width: 1.4 }, cell: (l) => variation(l) },
    { key: "color", on: true, column: { label: t("export.f.color"), width: 1 }, cell: (l) => names.color(l.color) || "" },
    { key: "size", on: true, column: { label: t("export.f.size"), width: 0.6 }, cell: (l) => names.size(l.size) || "" },
    { key: "left", on: true, column: { label: t("export.f.left"), align: "end", width: 0.8 }, cell: (l) => num(l.item?.quantity) },
    { key: "sku", column: { label: t("export.f.sku"), width: 1.5 }, cell: (l) => l.item?.sku ?? "" },
    { key: "brand", column: { label: t("export.f.brand"), width: 1 }, cell: (l) => l.item?.brand ?? "" },
    { key: "category", column: { label: t("export.f.category"), width: 1 }, cell: (l) => l.item?.category ?? "" },
    { key: "location", column: { label: t("export.f.location"), width: 0.9 }, cell: (l) => l.item?.location ?? "" },
    { key: "price", column: { label: t("export.f.price"), align: "end", width: 0.9 }, cell: (l) => (l.item ? money(l.item.price_cents) : "") },
    { key: "sold", column: { label: t("export.f.sold"), align: "end", width: 0.6 }, cell: (l) => num(l.sold) },
    { key: "revenue", column: { label: t("export.f.revenue"), align: "end", width: 0.9 }, cell: (l) => money(l.revenue) },
    { key: "status", column: { label: t("export.f.status"), width: 0.9 }, cell: (l) => (l.item ? t(`stock.${l.item.stock_status}`) : t("soldRestock.gone")) },
    { key: "alertAt", column: { label: t("export.f.alertAt"), align: "end", width: 0.7 }, cell: (l) => num(l.item?.low_stock_threshold) },
    { key: "toOrder", column: { label: t("export.f.toOrder"), align: "end", width: 0.8 }, cell: (l) => (l.suggested ? num(l.suggested) : { text: "", csv: "" }) },
  ];
  // Stable while the dialog is open, so ticked columns aren't reset.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const exportFields = useMemo(() => FIELDS.map((f) => ({ key: f.key, label: f.column.label, on: f.on })), [t]);

  const build = (ids: Set<string>, keys: Set<string>): Report => {
    const picked = shown.filter((l) => ids.has(keyOf(l))).sort(order);
    const cols = FIELDS.filter((f) => keys.has(f.key));
    return {
      title: t("soldRestock.title"),
      subtitle: [scope, periodLabel(period), ...windowsText],
      summary: [
        { label: t("soldRestock.tileUnits"), value: String(picked.reduce((n, l) => n + l.sold, 0)) },
        { label: t("soldRestock.tileRevenue"), value: formatMoney(picked.reduce((n, l) => n + l.revenue, 0)) },
        { label: t("soldRestock.tileVariations"), value: String(picked.length) },
        { label: t("soldRestock.tileRestock"), value: String(picked.filter((l) => l.needsRestock).length) },
      ],
      columns: cols.map((c) => c.column),
      rows: picked.map((l) => cols.map((c) => c.cell(l))),
      footer: t("export.created", { date: new Date().toLocaleString(locale, { timeZone, dateStyle: "medium", timeStyle: "short", hourCycle: "h23" }) }),
      dir: lang === "he" ? "rtl" : "ltr",
      fileName: fileName("sold-restock", scope, period === "custom" ? `${dates.from}_${dates.to}` : period),
      pageLabel: (n, count) => t("export.page", { n, count }),
    };
  };

  const tile = (label: string, value: string, testid?: string) => (
    <div className="rounded-lg border bg-card p-3" data-testid={testid}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
    </div>
  );

  return (
    <div aria-busy={reloading || undefined}
      className={cn("grid grid-cols-1 gap-4 [&>*]:transition-opacity", reloading && "[&>*:nth-child(n+4)]:pointer-events-none [&>*:nth-child(n+4)]:opacity-50")}>
      <div className="grid gap-1">
        <Link href={`/sales?store=${store ?? ""}`} className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground underline">
          <ArrowLeft className="size-3.5 rtl:rotate-180" /> {t("nav.sales")}
        </Link>
        <h1 className="text-2xl font-semibold">{t("soldRestock.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("soldRestock.intro")}</p>
      </div>

      {/* Store + period (reloads) */}
      <div className="grid gap-2">
        {isOwner && stores.length > 1 && (
          <NativeSelect value={shownStore} onChange={(e) => go({ store: e.target.value })} aria-label={t("dashboard.store")} className="w-auto min-w-40 justify-self-start">
            <option value="">{t("common.allStores")}</option>
            {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </NativeSelect>
        )}
        <div className="flex flex-wrap gap-1" role="group" aria-label={t("soldRestock.period")}>
          {SOLD_PERIODS.map((p) => (
            <button key={p} type="button" onClick={() => p === "custom" ? setChosen({ period: "custom" }) : go({ period: p })}
              aria-pressed={p === (chosen.period === "custom" ? "custom" : shownPeriod)} data-testid={`sold-period-${p}`}
              className={cn("flex h-10 items-center rounded-md border px-3 text-sm transition-transform active:scale-95",
                p === (chosen.period === "custom" ? "custom" : shownPeriod) ? "bg-foreground text-background" : "bg-background")}>
              {periodLabel(p)}
            </button>
          ))}
        </div>
        {(chosen.period === "custom" || period === "custom") && (
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); go({ period: "custom", ...dates }); }}>
            <label className="grid gap-1 text-xs text-muted-foreground">{t("soldRestock.from")}
              <Input type="date" value={dates.from} max={today} onChange={(e) => setDates((d) => ({ from: e.target.value, to: d.to < e.target.value ? e.target.value : d.to }))} data-testid="sold-from" />
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">{t("soldRestock.to")}
              <Input type="date" value={dates.to} min={dates.from} max={today} onChange={(e) => setDates((d) => ({ ...d, to: e.target.value }))} data-testid="sold-to" />
            </label>
            <Button type="submit" disabled={!dates.from || !dates.to} data-testid="sold-apply">{t("soldRestock.apply")}</Button>
          </form>
        )}
        {windows.length > 0 && (
          <ul className="grid gap-0.5 text-sm text-muted-foreground" data-testid="sold-window">
            {windowsText.map((w, i) => <li key={i}>{w}</li>)}
          </ul>
        )}
      </div>

      {windows.length === 0 && missing ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground" data-testid="sold-empty">{missing}</p>
      ) : lines.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground" data-testid="sold-empty">{t("soldRestock.nothing")}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {tile(t("soldRestock.tileUnits"), String(units), "sold-units")}
            {tile(t("soldRestock.tileRevenue"), formatMoney(revenue))}
            {tile(t("soldRestock.tileVariations"), String(lines.length))}
            {tile(t("soldRestock.tileRestock"), String(needCount), "sold-need")}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="tablist" className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
              {(["restock", "all"] as Show[]).map((s) => (
                <button key={s} type="button" role="tab" aria-selected={show === s} onClick={() => setShow(s)} data-testid={`sold-show-${s}`}
                  className={cn("rounded-md px-3 py-1.5 text-sm font-medium", show === s ? "bg-brand-pale" : "text-muted-foreground")}>
                  {s === "restock" ? t("soldRestock.showRestock", { count: needCount }) : t("soldRestock.showAll", { count: lines.length })}
                </button>
              ))}
            </div>
            {shown.length > 0 && (
              <Button type="button" variant="outline" size="sm" onClick={() => setExporting(true)} data-testid="sold-export">
                <FileDown /> {t("export.button")}
              </Button>
            )}
          </div>

          {shown.length === 0 ? (
            <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{t("soldRestock.allFine")}</p>
          ) : (
            <div className="grid gap-5">
              {sections.map((s) => (
                <section key={s.store_id} className="grid gap-2" data-testid="sold-store">
                  {(manyStores || !store) && <h2 className="text-sm font-semibold text-muted-foreground">{storeName.get(s.store_id) ?? "—"}</h2>}
                  {s.products.map((p) => (
                    <div key={p.name} className="rounded-lg border bg-card" data-testid="sold-product">
                      <div className="flex items-baseline justify-between gap-2 border-b px-3 py-2">
                        {p.lines[0].item
                          ? <Link href={productHref(p.lines[0].item_id)} className="min-w-0 break-words font-medium hover:underline">{p.name}</Link>
                          : <span className="min-w-0 break-words font-medium">{p.name}</span>}
                        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                          {t("soldRestock.sold", { count: p.lines.reduce((n, l) => n + l.sold, 0) })} · {formatMoney(p.lines.reduce((n, l) => n + l.revenue, 0))}
                        </span>
                      </div>
                      <ul className="divide-y">
                        {p.lines.map((l) => (
                          <li key={keyOf(l)} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2" data-testid="sold-line">
                            <span className="min-w-0 flex-1 break-words text-sm">{variation(l)}</span>
                            <span className="text-sm tabular-nums">{t("soldRestock.sold", { count: l.sold })}</span>
                            <span className="text-sm tabular-nums text-muted-foreground">
                              {l.item ? t("common.left", { count: l.item.quantity }) : t("soldRestock.gone")}
                            </span>
                            {l.item && <StockBadge status={l.item.stock_status} />}
                            {l.needsRestock && l.item && (
                              <Button type="button" size="sm" variant="outline" onClick={() => setSettingQty(l.item!)} data-testid="sold-restock">
                                <PackagePlus /> {t("soldRestock.order", { count: l.suggested })}
                              </Button>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </section>
              ))}
            </div>
          )}
        </>
      )}

      <ExportDialog open={exporting} onOpenChange={setExporting} title={t("soldRestock.title")}
        description={[scope, periodLabel(period)].join(" · ")}
        groups={groups} fields={exportFields} onExport={(format, ids, keys) => exportReport(build(ids, keys), format)} />
      <QuantityDialog item={settingQty} onClose={() => setSettingQty(null)} needsApproval={settingQty ? locked(settingQty.store_id) : false} />
    </div>
  );
}
