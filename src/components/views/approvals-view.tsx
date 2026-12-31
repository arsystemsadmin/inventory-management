"use client";

import { ArrowRight, Inbox } from "lucide-react";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { LocalTime } from "@/components/local-time";
import { ApprovalActions } from "@/components/sales/approval-actions";
import { formatMoney } from "@/lib/format";
import { useT } from "@/i18n/client";
import { useNames } from "@/lib/use-names";

export type ApprovalReq = {
  id: string; kind: "archive_item" | "void_sale" | "edit_item" | "exchange_sale"; status: "pending" | "approved" | "rejected";
  item_id: string | null; sale_id: string | null; store_id: string; reason: string | null;
  changes: Record<string, unknown> | null; requested_by: string; requested_at: string;
  decided_at: string | null; decision_note: string | null;
};
type ItemLite = { id: string; name: string; size: string | null; color: string | null; quantity: number } & Record<string, unknown>;
type SaleLite = { id: string; item_name: string; size: string | null; color: string | null; quantity: number; total_cents: number };

const FIELD_LABELS = {
  name: "fields.name", sku: "fields.sku", category: "fields.category", size: "fields.size", color: "fields.color",
  price_cents: "fields.price", cost_cents: "fields.cost", low_stock_threshold: "fields.lowStockAlert", quantity_delta: "fields.removeStock",
  image_path: "fields.photo", variant_image_path: "fields.photo", variation_image_path: "fields.photo",
  brand: "pieces.brandShort", tags: "tags.title", alt_name: "fields.altName",
} as const;

function fmtField(k: string, v: unknown, units: (n: number) => string) {
  if (v === null || v === undefined || v === "") return "—";
  if (k.endsWith("_cents")) return formatMoney(Number(v));
  if (k === "quantity_delta") return units(-Number(v));
  if (Array.isArray(v)) return v.join(", ") || "—";
  return String(v);
}

export function ApprovalsView({
  reqs, items, sales, storeNames, peopleNames, isOwner,
}: {
  reqs: ApprovalReq[]; items: ItemLite[]; sales: SaleLite[]; storeNames: Record<string, string>;
  peopleNames: Record<string, string>; isOwner: boolean;
}) {
  const names = useNames();
  const t = useT();
  const units = (n: number) => t("approvals.units", { count: n });
  const itemById = new Map(items.map((i) => [i.id, i]));
  const saleById = new Map(sales.map((s) => [s.id, s]));
  const sorted = [...reqs].sort((a, b) => b.requested_at.localeCompare(a.requested_at));
  const pending = sorted.filter((r) => r.status === "pending");
  const done = sorted.filter((r) => r.status !== "pending");

  const describe = (r: ApprovalReq) => {
    if (r.kind === "exchange_sale") {
      const c = (r.changes ?? {}) as { old_total_cents?: number; new_total_cents?: number };
      return t("approvals.changeSale", { from: formatMoney(c.old_total_cents ?? 0), to: formatMoney(c.new_total_cents ?? 0) });
    }
    if (r.kind === "void_sale") {
      const s = saleById.get(r.sale_id!);
      return s ? t("approvals.voidSaleOf", { label: `${s.quantity} × ${s.item_name}${names.variant(s.size, s.color) ? ` (${names.variant(s.size, s.color)})` : ""} · ${formatMoney(s.total_cents)}` }) : t("approvals.voidSale");
    }
    const i = itemById.get(r.item_id!);
    const name = i ? `${i.name}${names.variant(i.size, i.color) ? ` (${names.variant(i.size, i.color)})` : ""}` : t("approvals.item");
    if (r.kind === "archive_item") {
      const scope = (r.changes?.scope as string | undefined) ?? "variation-store";
      const key = scope === "product-store" ? "approvals.removeProductStore"
        : scope === "variation-everywhere" ? "approvals.removeItemEverywhere"
        : scope === "product-everywhere" ? "approvals.removeProductEverywhere"
        : "approvals.removeItemStore";
      return t(key, { name });
    }
    return t("approvals.editItem", { name });
  };

  const statusText = (r: ApprovalReq) => (
    <span className={`shrink-0 text-sm font-medium ${r.status === "approved" ? "text-primary" : r.status === "rejected" ? "text-destructive" : "text-muted-foreground"}`}>
      {t(`approvals.status.${r.status}`)}
    </span>
  );

  const row = (r: ApprovalReq, actions: boolean) => {
    const i = r.item_id ? itemById.get(r.item_id) : null;
    return (
      <li key={r.id} className="grid gap-2 px-4 py-3">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <div className="min-w-0 flex-1">
            <div className="font-medium break-words">{describe(r)}</div>
            <div className="text-sm text-muted-foreground">
              <bdi>{storeNames[r.store_id]}</bdi> · <bdi>{peopleNames[r.requested_by] ?? "—"}</bdi> · <LocalTime iso={r.requested_at} />
            </div>
          </div>
          {!actions && statusText(r)}
        </div>
        {r.kind === "edit_item" && r.changes && (
          <ul className="divide-y divide-border rounded-lg border border-border bg-background px-3 text-sm">
            {Object.entries(r.changes).filter(([k]) => !k.startsWith("_")).map(([k, v]) => (
              <li key={k} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 py-1.5">
                <span className="shrink-0 text-muted-foreground">{k in FIELD_LABELS ? t(FIELD_LABELS[k as keyof typeof FIELD_LABELS]) : k}</span>
                {k !== "quantity_delta" && i && (
                  <>
                    <span className="tabular-nums text-muted-foreground line-through">{fmtField(k, i[k], units)}</span>
                    <ArrowRight className="size-4 shrink-0 self-center text-muted-foreground rtl:rotate-180" strokeWidth={1.5} aria-hidden />
                  </>
                )}
                <span className="font-medium tabular-nums">{fmtField(k, v, units)}</span>
                {k === "quantity_delta" && i && <span className="text-muted-foreground">({t("approvals.currently", { count: i.quantity })})</span>}
              </li>
            ))}
          </ul>
        )}
        {r.kind === "exchange_sale" && r.changes && (() => {
          const c = r.changes as {
            lines?: { item_name: string; size: string | null; color: string | null; quantity: number; unit_price_cents: number }[];
            old_total_cents?: number; new_total_cents?: number; payment_method?: string; payment_other?: string | null;
          };
          const back = (c.old_total_cents ?? 0) - (c.new_total_cents ?? 0);
          const sold = r.sale_id ? saleById.get(r.sale_id) : null;
          return (
            <div className="grid gap-1 rounded-lg border border-border bg-background px-3 py-2 text-sm">
              {sold && <div className="text-muted-foreground">{t("approvals.changeFrom", { label: `${sold.quantity} × ${sold.item_name}` })}</div>}
              <div className="font-medium">{t("approvals.changeTo")}</div>
              <ul className="grid gap-0.5">
                {(c.lines ?? []).map((l, i) => (
                  <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="min-w-0 break-words"><span className="tabular-nums">{l.quantity} ×</span> <bdi>{l.item_name}</bdi>{names.variant(l.size, l.color) ? ` (${names.variant(l.size, l.color)})` : ""}</span>
                    <span className="tabular-nums">{formatMoney(l.unit_price_cents * l.quantity)}</span>
                  </li>
                ))}
              </ul>
              {back > 0 && (
                <div className="font-semibold tabular-nums">
                  {t("approvals.giveBack", { amount: formatMoney(back), method: c.payment_method === "other" ? (c.payment_other ?? t("payment.other")) : t(`payment.${(c.payment_method ?? "cash") as "cash" | "credit" | "other"}`) })}
                </div>
              )}
            </div>
          );
        })()}
        {r.reason && <p className="text-sm break-words">“{r.reason}”</p>}
        {r.decision_note && <p className="text-sm text-muted-foreground">{t("approvals.note", { note: r.decision_note })}</p>}
        {actions && (
          <div className="flex justify-end pt-1">
            <ApprovalActions id={r.id} />
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="grid gap-4">
      <h1 className="text-2xl font-semibold">{isOwner ? t("nav.approvals") : t("approvals.myRequests")}</h1>
      <p className="text-sm text-muted-foreground">
        {isOwner
          ? t("approvals.introOwner")
          : t("approvals.introEmployee")}
      </p>
      <section className="grid gap-2">
        <h2 className="text-base font-semibold">{t("approvals.pending", { count: pending.length })}</h2>
        {pending.length === 0 ? (
          <div className="rounded-lg border border-border bg-card">
            <EmptyState isCompact title={t("approvals.nothing")} icon={<Inbox className="size-5" strokeWidth={1.5} aria-hidden />} />
          </div>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">{pending.map((r) => row(r, isOwner))}</ul>
        )}
      </section>
      {done.length > 0 && (
        <section className="grid gap-2">
          <h2 className="text-base font-semibold">{t("approvals.history")}</h2>
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">{done.map((r) => row(r, false))}</ul>
        </section>
      )}
    </div>
  );
}
