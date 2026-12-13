"use client";

import { useMemo, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ExportDialog, type ExportGroup } from "@/components/export/export-dialog";
import { exportReport, fileName, type Cell, type Report } from "@/lib/export/report";
import { formatMoney } from "@/lib/format";
import type { Sale } from "@/lib/types";
import { useLang, useLocale, useT } from "@/i18n/client";
import { useNames } from "@/lib/use-names";

const cashOf = (s: Sale) => s.cash_cents ?? (s.payment_method === "credit" || s.payment_method === "other" ? 0 : s.total_cents);
const creditOf = (s: Sale) => s.credit_cents ?? (s.payment_method === "credit" ? s.total_cents : 0);
const otherOf = (s: Sale) => s.other_cents ?? (s.payment_method === "other" ? s.total_cents : 0);
const money = (cents: number): Cell => ({ text: formatMoney(cents), csv: (cents / 100).toFixed(2) });

/**
 * Download the sales list as it's filtered on screen (store, period, seller,
 * payment, status, search), for the products and variations picked.
 */
export function SalesExport({ rows, storeNames, peopleNames, scope, filters }: {
  /** The filtered, sorted list on screen. */
  rows: Sale[];
  storeNames: Map<string, string>;
  peopleNames: Record<string, string>;
  /** "Dizengoff Pop-up · Last 7 days" */
  scope: string;
  /** Active filters in words ("Seller: Noa", "Credit"…). */
  filters: string[];
}) {
  const t = useT();
  const lang = useLang();
  const locale = useLocale();
  const names = useNames();
  const [open, setOpen] = useState(false);
  const manyStores = new Set(rows.map((s) => s.store_id)).size > 1;

  const groups = useMemo<ExportGroup[]>(() => {
    const byName = new Map<string, { sales: Sale[]; items: Map<string, Sale[]> }>();
    for (const s of rows) {
      const g = byName.get(s.item_name) ?? { sales: [] as Sale[], items: new Map<string, Sale[]>() };
      g.sales.push(s);
      g.items.set(s.item_id, [...(g.items.get(s.item_id) ?? []), s]);
      byName.set(s.item_name, g);
    }
    return [...byName.entries()].sort(([a], [b]) => a.localeCompare(b, lang)).map(([name, g]) => ({
      key: name, label: name,
      sub: `${t("sales.countSales", { count: g.sales.length })} · ${formatMoney(g.sales.reduce((n, s) => n + (s.voided_at ? 0 : s.total_cents), 0))}`,
      options: [...g.items.entries()].map(([id, ss]) => ({
        id,
        label: names.variant(ss[0].size, ss[0].color) || t("common.standard"),
        sub: [manyStores ? storeNames.get(ss[0].store_id) : null, t("sales.countSales", { count: ss.length })].filter(Boolean).join(" · "),
      })).sort((a, b) => a.label.localeCompare(b.label, lang)),
    }));
  }, [rows, names, t, lang, manyStores, storeNames]);

  const payText = (s: Sale) => {
    const m = s.payment_method ?? "cash";
    if (m === "split") return `${t("payment.cash")} ${formatMoney(cashOf(s))} + ${t("payment.credit")} ${formatMoney(creditOf(s))}`;
    if (m === "other") return s.payment_other || t("payment.other");
    return t(`payment.${m}`);
  };

  const build = (ids: Set<string>): Report => {
    const picked = rows.filter((s) => ids.has(s.item_id));
    const valid = picked.filter((s) => !s.voided_at);
    const sum = (f: (s: Sale) => number) => valid.reduce((n, s) => n + f(s), 0);
    const other = sum(otherOf);
    const partial = ids.size < groups.reduce((n, g) => n + g.options.length, 0);
    const columns: Report["columns"] = [
      { label: t("export.col.date"), width: 1.3 },
      { label: t("export.col.product"), width: 2 },
      { label: t("export.col.variation"), width: 1.6 },
      { label: t("export.col.qty"), align: "end", width: 0.5 },
      { label: t("export.col.payment"), width: 1.5 },
      { label: t("export.col.seller"), width: 1.1 },
      ...(manyStores ? [{ label: t("export.col.store"), width: 1.2 }] : []),
      { label: t("export.col.total"), align: "end", width: 1 },
    ];
    return {
      title: t("export.salesTitle"),
      subtitle: [scope, ...(filters.length ? [filters.join(" · ")] : []), ...(partial ? [t("export.someProducts", { count: new Set(picked.map((s) => s.item_name)).size })] : [])],
      summary: [
        { label: t("export.col.total"), value: formatMoney(sum((s) => s.total_cents)) },
        { label: t("export.sum.sales"), value: String(valid.length) },
        { label: t("export.sum.units"), value: String(sum((s) => s.quantity)) },
        { label: t("payment.cash"), value: formatMoney(sum(cashOf)) },
        { label: t("payment.credit"), value: formatMoney(sum(creditOf)) },
        ...(other ? [{ label: t("payment.other"), value: formatMoney(other) }] : []),
      ],
      columns,
      rows: picked.map((s) => {
        const d = new Date(s.created_at);
        return [
          { text: d.toLocaleString(locale, { day: "numeric", month: "numeric", year: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }), csv: `${d.toLocaleDateString("en-CA")} ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}` },
          s.voided_at ? `${s.item_name} (${t("sales.voided")})` : s.item_name,
          names.variant(s.size, s.color) || "",
          { text: String(s.quantity), csv: s.quantity },
          payText(s),
          peopleNames[s.sold_by] ?? "—",
          ...(manyStores ? [storeNames.get(s.store_id) ?? ""] : []),
          money(s.total_cents),
        ];
      }),
      footer: t("export.created", { date: new Date().toLocaleString(locale, { dateStyle: "medium", timeStyle: "short", hourCycle: "h23" }) }),
      dir: lang === "he" ? "rtl" : "ltr",
      fileName: fileName("sales-report", scope),
      pageLabel: (n, count) => t("export.page", { n, count }),
    };
  };

  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)} disabled={rows.length === 0} data-testid="sales-export">
        <Download /> {t("export.button")}
      </Button>
      <ExportDialog open={open} onOpenChange={setOpen} title={t("export.salesTitle")}
        description={[scope, ...filters].join(" · ")} groups={groups}
        onExport={(format, ids) => exportReport(build(ids), format)} />
    </>
  );
}
