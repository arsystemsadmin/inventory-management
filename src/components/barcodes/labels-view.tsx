"use client";

import { searchableCategory, searchableTags } from "@/lib/tags";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Minus, Plus, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { formatMoney } from "@/lib/format";
import type { Item } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/client";
import { useNames } from "@/lib/use-names";
import { searchableName } from "@/lib/color-names";

/** The barcode itself: EAN-13 when the code is a valid one, Code 128 for anything else. */
export function BarcodeSvg({ code, height = 40, className }: { code: string; height?: number; className?: string }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    let cancelled = false;
    import("jsbarcode").then(({ default: JsBarcode }) => {
      if (cancelled || !ref.current) return;
      const opts = { height, margin: 0, fontSize: 12, textMargin: 1, width: 1.6, displayValue: true };
      try {
        JsBarcode(ref.current, code, { ...opts, format: /^\d{13}$/.test(code) ? "EAN13" : "CODE128", flat: true });
      } catch {
        try { JsBarcode(ref.current, code, { ...opts, format: "CODE128" }); } catch { /* unprintable code */ }
      }
    });
    return () => { cancelled = true; };
  }, [code, height]);
  return <svg ref={ref} className={className} role="img" aria-label={code} />;
}

type Layout = "sheet" | "roll";

export function LabelsView({ items, stores, initialStore, initialName, initialColor, initialIds = [] }: {
  items: Item[]; stores: { id: string; name: string }[]; initialStore: string; initialName: string; initialColor: string;
  /** Just these items (e.g. the pieces added a moment ago). */
  initialIds?: string[];
}) {
  const names = useNames();
  const t = useT();
  const [store, setStore] = useState(initialStore);
  const [q, setQ] = useState(initialName);
  const [layout, setLayout] = useState<Layout>("sheet");
  const [showPrice, setShowPrice] = useState(true);
  const [copies, setCopies] = useState<Record<string, number>>({});

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items
      .filter((i) => i.store_id === store && i.sku)
      .filter((i) => !initialColor || (i.color ?? "").toLowerCase() === initialColor.toLowerCase())
      .filter((i) => !initialIds.length || initialIds.includes(i.id))
      .filter((i) => !needle || [i.name, searchableName(i.color), searchableName(i.size), i.sku, searchableCategory(i.category), searchableTags(i.tags), i.brand].some((x) => x?.toLowerCase().includes(needle)))
      .sort((a, b) => a.name.localeCompare(b.name) || (a.color ?? "").localeCompare(b.color ?? "") || (a.size ?? "").localeCompare(b.size ?? ""));
  }, [items, store, q, initialColor, initialIds]);

  // Default: one label per piece in stock.
  const count = (i: Item) => copies[i.id] ?? Math.max(0, i.quantity);
  const setCount = (id: string, n: number) => setCopies((c) => ({ ...c, [id]: Math.max(0, Math.min(500, n)) }));
  const labels = list.flatMap((i) => Array.from({ length: count(i) }, (_, k) => ({ item: i, key: `${i.id}-${k}` })));
  const missing = items.filter((i) => i.store_id === store && !i.sku).length;

  return (
    <div className="grid gap-4">
      <div className="print:hidden grid gap-4">
        <Link href="/inventory" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
          <ArrowLeft className="size-4 rtl:rotate-180" /> {t("nav.inventory")}
        </Link>
        <div>
          <h1 className="text-2xl font-semibold">{t("labels.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("labels.intro")}</p>
        </div>
        <Card>
          <CardContent className="grid gap-3 pt-6 sm:grid-cols-2">
            {stores.length > 1 && (
              <NativeSelect value={store} onChange={(e) => setStore(e.target.value)} aria-label={t("dashboard.store")}>
                {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </NativeSelect>
            )}
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("labels.search")} />
            <div className="flex gap-2 sm:col-span-2">
              {(["sheet", "roll"] as const).map((l) => (
                <Button key={l} type="button" variant={layout === l ? "default" : "outline"} className="flex-1" onClick={() => setLayout(l)}>
                  {t(`labels.layout.${l}`)}
                </Button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} className="size-4" />
              {t("labels.showPrice")}
            </label>
            {missing > 0 && <p className="text-sm text-amber-700 sm:col-span-2">{t("labels.missing", { count: missing })}</p>}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-0">
            {list.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">{t("labels.none")}</p>
            ) : (
              <ul className="max-h-[50dvh] divide-y overflow-y-auto">
                {list.map((i) => {
                  const v = names.variant(i.size, i.color);
                  return (
                    <li key={i.id} className="flex items-center gap-3 px-4 py-2">
                      <div className="min-w-0 flex-1">
                        <bdi className="block truncate font-medium">{i.name}</bdi>
                        <span className="block text-xs text-muted-foreground">
                          {v && <><bdi>{v}</bdi> · </>}<span dir="ltr">{i.sku}</span> · {t("sell.inStock", { count: i.quantity })}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button size="icon" variant="outline" className="size-8" aria-label={t("common.decrease")} onClick={() => setCount(i.id, count(i) - 1)}><Minus /></Button>
                        <span className="w-8 text-center tabular-nums">{count(i)}</span>
                        <Button size="icon" variant="outline" className="size-8" aria-label={t("common.increase")} onClick={() => setCount(i.id, count(i) + 1)}><Plus /></Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <div className="sticky bottom-[calc(5rem+env(safe-area-inset-bottom))] md:bottom-4 z-20 flex items-center gap-3 rounded-xl border bg-background/95 p-3 shadow-lg backdrop-blur">
          <span className="flex-1 text-sm">{t("labels.count", { count: labels.length })}</span>
          <Button size="lg" disabled={!labels.length} onClick={() => window.print()}><Printer /> {t("labels.print")}</Button>
        </div>
        <p className="text-xs text-muted-foreground">{t(`labels.tip.${layout}`)}</p>
      </div>

      {/* What gets printed. */}
      <style>{layout === "sheet"
        ? "@media print { @page { size: A4; margin: 10mm 7mm; } }"
        : "@media print { @page { size: 50mm 30mm; margin: 0; } }"}</style>
      <div className={cn("hidden print:grid", layout === "sheet" ? "grid-cols-3 gap-x-[2.5mm]" : "grid-cols-1")}>
        {labels.map(({ item, key }) => {
          const v = names.variant(item.size, item.color);
          return (
            <div key={key} className={cn("flex flex-col items-center justify-center overflow-hidden text-center text-black",
              layout === "sheet" ? "h-[34mm] break-inside-avoid border border-dashed border-gray-300 px-1" : "h-[30mm] w-[50mm] break-after-page px-1")}>
              <bdi className="w-full truncate text-[9pt] font-semibold leading-tight">{item.name}</bdi>
              <div className="flex w-full justify-center gap-2 text-[8pt] leading-tight">
                {v && <bdi className="truncate">{v}</bdi>}
                {showPrice && <span className="font-bold">{formatMoney(item.price_cents)}</span>}
              </div>
              <BarcodeSvg code={item.sku!} height={layout === "sheet" ? 34 : 30} className="mt-0.5 max-h-[18mm] max-w-full" />
            </div>
          );
        })}
      </div>
    </div>
  );
}
