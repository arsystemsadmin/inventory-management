"use client";

import { useMemo, useState } from "react";
import { FileDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ExportDialog, type ExportGroup } from "@/components/export/export-dialog";
import { exportReport, fileName, type Report } from "@/lib/export/report";
import { STOCK_ORDER } from "@/lib/format";
import type { Item } from "@/lib/types";
import { useLang, useLocale, useT } from "@/i18n/client";
import { useNames } from "@/lib/use-names";

/**
 * The restock list to send or print: every variation that's low, critical or
 * out, for the products and variations picked, with a blank column to fill in.
 */
export function RestockExport({ items, storeNames, scope }: {
  /** Variations in view (store / archived already applied). */
  items: Item[];
  storeNames: Map<string, string>;
  /** Store name or "All stores". */
  scope: string;
}) {
  const t = useT();
  const lang = useLang();
  const locale = useLocale();
  const names = useNames();
  const [open, setOpen] = useState(false);
  const needed = useMemo(() => items.filter((i) => !i.archived && i.stock_status !== "OK"), [items]);
  const manyStores = new Set(needed.map((i) => i.store_id)).size > 1;
  const variation = (i: Item) => names.variant(i.size, i.color) || t("common.standard");

  const groups = useMemo<ExportGroup[]>(() => {
    const byName = new Map<string, Item[]>();
    for (const i of needed) byName.set(i.name, [...(byName.get(i.name) ?? []), i]);
    return [...byName.entries()].sort(([a], [b]) => a.localeCompare(b, lang)).map(([name, vs]) => ({
      key: name, label: name,
      sub: vs.some((v) => v.stock_status === "OUT") ? t("stock.OUT") : undefined,
      options: vs.map((v) => ({
        id: v.id, label: variation(v),
        sub: [t("sell.inStock", { count: v.quantity }), manyStores ? storeNames.get(v.store_id) : null].filter(Boolean).join(" · "),
      })),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needed, lang, manyStores, storeNames, t, names]);

  const build = (ids: Set<string>): Report => {
    const picked = needed.filter((i) => ids.has(i.id))
      .sort((a, b) => a.name.localeCompare(b.name, lang) || STOCK_ORDER[a.stock_status] - STOCK_ORDER[b.stock_status] || variation(a).localeCompare(variation(b), lang));
    const out = picked.filter((i) => i.stock_status === "OUT").length;
    return {
      title: t("export.restockTitle"),
      subtitle: [scope],
      summary: [
        { label: t("export.sum.variations"), value: String(picked.length) },
        { label: t("stock.OUT"), value: String(out) },
        { label: t("export.sum.lowOrCritical"), value: String(picked.length - out) },
      ],
      columns: [
        { label: t("export.col.product"), width: 2 },
        { label: t("export.col.variation"), width: 1.6 },
        { label: t("fields.sku"), width: 1.2 },
        ...(manyStores ? [{ label: t("export.col.store"), width: 1.2 }] : []),
        { label: t("export.col.status"), width: 0.9 },
        { label: t("export.col.inStock"), align: "end" as const, width: 0.7 },
        { label: t("export.col.alertAt"), align: "end" as const, width: 0.7 },
        { label: t("export.col.toOrder"), align: "end" as const, width: 0.9 },
      ],
      rows: picked.map((i) => [
        i.name, variation(i), i.sku ?? "",
        ...(manyStores ? [storeNames.get(i.store_id) ?? ""] : []),
        t(`stock.${i.stock_status}`),
        { text: String(i.quantity), csv: i.quantity },
        { text: String(i.low_stock_threshold), csv: i.low_stock_threshold },
        { text: "", csv: "" },
      ]),
      footer: t("export.created", { date: new Date().toLocaleString(locale, { dateStyle: "medium", timeStyle: "short", hourCycle: "h23" }) }),
      dir: lang === "he" ? "rtl" : "ltr",
      fileName: fileName("restock-list", scope),
      pageLabel: (n, count) => t("export.page", { n, count }),
    };
  };

  if (!needed.length) return null;
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)} data-testid="restock-export">
        <FileDown /> {t("export.restockButton")}
      </Button>
      <ExportDialog open={open} onOpenChange={setOpen} title={t("export.restockTitle")} description={scope}
        groups={groups} onExport={(format, ids) => exportReport(build(ids), format)} />
    </>
  );
}
