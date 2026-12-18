"use client";

import { useMemo, useState } from "react";
import { formatMoney } from "@/lib/format";
import type { Sale } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useLocale, useT } from "@/i18n/client";
import { useNames } from "@/lib/use-names";
import { colorKeyAnyLang, normalizeName, sizeName } from "@/lib/color-names";

export type PieMeasure = "revenue" | "units" | "count";
export type PieGroup = "product" | "variation" | "color" | "size" | "seller" | "store" | "payment";

// Categorical slots (validated order: colorblind-safe between neighbours), light + dark.
// Grey is reserved for "Other" and always carries a label.
const SLOT_FILL = [
  "fill-[#257de0] dark:fill-[#338ced]", "fill-[#f47230] dark:fill-[#e76624]", "fill-[#00b894] dark:fill-[#00a888]",
  "fill-[#f2a600] dark:fill-[#d28e05]", "fill-[#ee7fac] dark:fill-[#e24d8b]", "fill-[#008a17] dark:fill-[#0aac23]",
];
const SLOT_BG = [
  "bg-[#257de0] dark:bg-[#338ced]", "bg-[#f47230] dark:bg-[#e76624]", "bg-[#00b894] dark:bg-[#00a888]",
  "bg-[#f2a600] dark:bg-[#d28e05]", "bg-[#ee7fac] dark:bg-[#e24d8b]", "bg-[#008a17] dark:bg-[#0aac23]",
];
const OTHER_FILL = "fill-[#9ca3af] dark:fill-[#6b7280]";
const OTHER_BG = "bg-[#9ca3af] dark:bg-[#6b7280]";
const MAX_SLICES = 6;

type Slice = { key: string; name: string; value: number; revenue: number; units: number; count: number; other?: boolean };

/** Donut of where sales come from, with a switch for what fills it and how it's split. */
export function PieBreakdown({
  sales, peopleNames, storeNames, showStores,
}: {
  sales: Sale[];
  peopleNames: Record<string, string>;
  storeNames: Map<string, string>;
  showStores: boolean;
}) {
  const names = useNames();
  const t = useT();
  const locale = useLocale();
  const [measure, setMeasure] = useState<PieMeasure>("revenue");
  const [by, setBy] = useState<PieGroup>("product");
  const [active, setActive] = useState<string | null>(null);

  const groups: PieGroup[] = ["product", "variation", "color", "size", "seller", ...(showStores ? ["store" as const] : []), "payment"];

  const slices = useMemo(() => {
    const keyOf = (s: Sale): [string, string] => {
      switch (by) {
        case "product": return [`${s.store_id}|${s.item_name.trim().toLowerCase()}`, s.item_name];
        case "variation": {
          const v = names.variant(s.size, s.color);
          return [s.item_id, v ? `${s.item_name} · ${v}` : s.item_name];
        }
        // "Black" and "שחור" are the same slice, named in the app's language.
        case "color": return [colorKeyAnyLang(s.color), names.color(s.color?.trim()) || t("common.noColor")];
        case "size": return [normalizeName(sizeName(s.size, "en")), names.size(s.size?.trim()) || t("common.noSize")];
        case "seller": return [s.sold_by, peopleNames[s.sold_by] ?? "—"];
        case "store": return [s.store_id, storeNames.get(s.store_id) ?? "—"];
        case "payment": {
          const m = s.payment_method ?? "cash";
          return m === "other" ? [`other|${(s.payment_other ?? "").toLowerCase()}`, s.payment_other || t("payment.other")] : [m, t(`payment.${m}`)];
        }
      }
    };
    const map = new Map<string, Slice>();
    for (const s of sales) {
      const [key, name] = keyOf(s);
      const g = map.get(key) ?? { key, name, value: 0, revenue: 0, units: 0, count: 0 };
      g.revenue += s.total_cents; g.units += s.quantity; g.count += 1;
      map.set(key, g);
    }
    const all = [...map.values()].map((g) => ({ ...g, value: g[measure] })).filter((g) => g.value > 0)
      .sort((a, b) => b.value - a.value);
    if (all.length <= MAX_SLICES + 1) return all;
    // Keep the biggest few; fold the rest into one labelled "Other" slice.
    const rest = all.slice(MAX_SLICES);
    return [...all.slice(0, MAX_SLICES), rest.reduce<Slice>((o, g) => ({
      ...o, value: o.value + g.value, revenue: o.revenue + g.revenue, units: o.units + g.units, count: o.count + g.count,
    }), { key: "__other", name: t("pie.others", { count: rest.length }), value: 0, revenue: 0, units: 0, count: 0, other: true })];
  }, [sales, by, measure, peopleNames, storeNames, t, names]);

  const total = slices.reduce((n, s) => n + s.value, 0);
  const fmt = (n: number) => (measure === "revenue" ? formatMoney(n) : n.toLocaleString(locale));
  const pct = (n: number) => (total ? `${Math.round((n / total) * 1000) / 10}%` : "0%");
  const shown = slices.find((s) => s.key === active) ?? null;

  // Donut geometry (viewBox 0..100). One full slice is a ring, not an arc.
  const R = 48, r = 30, C = 50;
  const point = (rad: number, a: number) => [C + rad * Math.sin(a), C - rad * Math.cos(a)];
  let angle = 0;
  const arcs = slices.map((s, i) => {
    const sweep = total ? (s.value / total) * Math.PI * 2 : 0;
    const a0 = angle, a1 = angle + sweep;
    angle = a1;
    const large = sweep > Math.PI ? 1 : 0;
    const [x0, y0] = point(R, a0), [x1, y1] = point(R, a1), [x2, y2] = point(r, a1), [x3, y3] = point(r, a0);
    const d = sweep >= Math.PI * 2 - 1e-6
      ? `M ${C} ${C - R} A ${R} ${R} 0 1 1 ${C - 0.01} ${C - R} Z M ${C} ${C - r} A ${r} ${r} 0 1 0 ${C - 0.01} ${C - r} Z`
      : `M ${x0} ${y0} A ${R} ${R} 0 ${large} 1 ${x1} ${y1} L ${x2} ${y2} A ${r} ${r} 0 ${large} 0 ${x3} ${y3} Z`;
    return { s, d, fill: s.other ? OTHER_FILL : SLOT_FILL[i % SLOT_FILL.length], bg: s.other ? OTHER_BG : SLOT_BG[i % SLOT_BG.length] };
  });

  const seg = <T extends string>(cur: T, opts: [T, string][], set: (v: T) => void, aria: string, wrap = false) => (
    <div role="group" aria-label={aria} className={cn("flex gap-1", wrap ? "flex-wrap" : "rounded-md border p-0.5")}>
      {opts.map(([v, l]) => (
        <button key={v} type="button" aria-pressed={cur === v} onClick={() => { set(v); setActive(null); }}
          className={cn(wrap ? "rounded-md border px-2.5 py-1 text-xs font-medium" : "rounded px-2.5 py-1 text-xs font-medium",
            cur === v ? "border-brand-olive/50 bg-brand-yellow text-brand-deep" : "text-muted-foreground hover:text-foreground")}>
          {l}
        </button>
      ))}
    </div>
  );

  return (
    <div className="grid gap-3">
      <div className="grid gap-2">
        {seg(measure, [["revenue", t("sales.revenue")], ["units", t("sales.units")], ["count", t("salesChart.salesCount")]], setMeasure, t("pie.show"))}
        {seg(by, groups.map((g) => [g, t(`pie.by_${g}`)] as [PieGroup, string]), setBy, t("pie.splitBy"), true)}
      </div>

      {slices.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t("sales.empty")}</p>
      ) : (
        <div className="grid items-center gap-4 sm:grid-cols-[minmax(0,14rem)_1fr]">
          <div className="relative mx-auto aspect-square w-full max-w-[14rem]" onMouseLeave={() => setActive(null)}>
            <svg viewBox="0 0 100 100" className="size-full" role="img" aria-label={t("pie.aria", { by: t(`pie.by_${by}`) })}>
              {arcs.map(({ s, d, fill }) => (
                <path key={s.key} d={d} fillRule="evenodd"
                  className={cn(fill, "cursor-pointer stroke-background transition-opacity", active && active !== s.key && "opacity-35")}
                  strokeWidth={1} strokeLinejoin="round"
                  onMouseEnter={() => setActive(s.key)} onClick={() => setActive(active === s.key ? null : s.key)} />
              ))}
            </svg>
            {/* Centre: the tapped slice, else the total. Text inks only. */}
            <div className="pointer-events-none absolute inset-0 grid place-content-center px-10 text-center">
              <div className="truncate text-xs text-muted-foreground"><bdi>{shown ? shown.name : t("pie.total")}</bdi></div>
              <div className="text-lg font-semibold tabular-nums leading-tight">{fmt(shown ? shown.value : total)}</div>
              {shown && <div className="text-xs text-muted-foreground tabular-nums">{pct(shown.value)}</div>}
            </div>
          </div>

          {/* Legend: always present, so colour never carries meaning alone. */}
          <ul className="grid gap-1">
            {arcs.map(({ s, bg }) => (
              <li key={s.key}>
                <button type="button" onClick={() => setActive(active === s.key ? null : s.key)}
                  onMouseEnter={() => setActive(s.key)} onMouseLeave={() => setActive(null)}
                  className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm hover:bg-muted",
                    active === s.key && "bg-muted", active && active !== s.key && "opacity-60")}>
                  <span className={cn("size-3 shrink-0 rounded-sm", bg)} aria-hidden />
                  <bdi className="min-w-0 flex-1 truncate">{s.name}</bdi>
                  <span className="shrink-0 font-semibold tabular-nums">{fmt(s.value)}</span>
                  <span className="w-12 shrink-0 text-end text-xs text-muted-foreground tabular-nums">{pct(s.value)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
