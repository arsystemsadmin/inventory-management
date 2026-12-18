"use client";

import { useMemo, useState, useTransition } from "react";
import { useLoadingWhile } from "@/lib/nav-progress";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { FileUp, PackagePlus, Search, X } from "lucide-react";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { LocalTime } from "@/components/local-time";
import { SaleRowActions } from "@/components/sales/sale-row-actions";
import { PaymentBadge } from "@/components/sales/payment-badge";
import { SaleProofButton } from "@/components/sales/sale-proof-button";
import { SalesChart } from "@/components/sales/sales-chart";
import { PieBreakdown } from "@/components/sales/pie-breakdown";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import { UnmatchedPayments } from "@/components/sales/unmatched-payments";
import { ReceiptButton } from "@/components/sales/receipt-dialog";
import { SaleChangeButton } from "@/components/sales/sale-change-dialog";
import { SalesExport } from "@/components/export/sales-export";
import type { SaleRefund } from "@/lib/sale-change";
import type { ReceiptInfo } from "@/lib/receipts/types";
import type { PaymentEvent } from "@/lib/payments/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { formatMoney } from "@/lib/format";
import { PAYMENT_METHODS, type PaymentMethod, type Sale } from "@/lib/types";
import { SALES_RANGES, type SalesRange } from "@/lib/sales-range";
import { useT } from "@/i18n/client";
import { useNames } from "@/lib/use-names";
import { searchableName } from "@/lib/color-names";

type Status = "active" | "voided" | "all";
type Sort = "newest" | "oldest" | "highest" | "lowest";
const PAGE = 15;
const ALL_STORES = "__all";

const cashOf = (s: Sale) => s.cash_cents ?? (s.payment_method === "credit" || s.payment_method === "other" ? 0 : s.total_cents);
const creditOf = (s: Sale) => s.credit_cents ?? (s.payment_method === "credit" ? s.total_cents : 0);
const otherOf = (s: Sale) => s.other_cents ?? (s.payment_method === "other" ? s.total_cents : 0);

export function SalesView({
  sales, stores, peopleNames, pendingVoidIds, isOwner, range, store, asOf, unmatched = [], terminalNames = {},
  receipts = {}, receiptsOn = false, refunds = [],
}: {
  sales: Sale[]; stores: { id: string; name: string }[]; peopleNames: Record<string, string>;
  pendingVoidIds: string[]; isOwner: boolean; range: SalesRange; store?: string; asOf: string;
  /** Card payments waiting to be matched to items (card terminals). */
  unmatched?: PaymentEvent[]; terminalNames?: Record<string, string>;
  /** Receipts by sale reference (cart id, else sale id). */
  receipts?: Record<string, ReceiptInfo>; receiptsOn?: boolean;
  /** Refunds made in the period (by when the money went back). */
  refunds?: SaleRefund[];
}) {
  const names = useNames();
  const t = useT();
  const router = useRouter();
  // Period and store reload the page: show the choice straight away and dim the old figures meanwhile.
  const [reloading, startReload] = useTransition();
  const [chosen, setChosen] = useState<{ store?: string; range?: SalesRange }>({});
  useLoadingWhile(reloading);
  const shownRange = reloading && chosen.range ? chosen.range : range;
  const shownStore = reloading && chosen.store !== undefined ? chosen.store : store ?? "";
  const storeName = new Map(stores.map((s) => [s.id, s.name]));
  const pendingSet = new Set(pendingVoidIds);
  // Lines voided because the sale's items were changed show as "replaced".
  const editedRefs = new Set(sales.filter((s) => s.edited_at && !s.voided_at).map((s) => s.cart_id ?? s.id));
  const shownRefunds = store ? refunds.filter((r) => r.store_id === store) : refunds;
  const refundTotal = shownRefunds.reduce((n, r) => n + r.amount_cents, 0);

  // Filters that work on the loaded period (no reload needed).
  const [q, setQ] = useState("");
  const [seller, setSeller] = useState("");
  const [payment, setPayment] = useState<PaymentMethod | "">("");
  const [status, setStatus] = useState<Status>("active");
  const [sort, setSort] = useState<Sort>("newest");
  const [limit, setLimit] = useState(PAGE);

  const sellers = useMemo(
    () => Array.from(new Set(sales.map((s) => s.sold_by)))
      .map((id) => ({ id, name: peopleNames[id] ?? "—" }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    [sales, peopleNames],
  );

  // Everything except status: totals and the chart always use non-voided sales.
  const matching = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return sales.filter((s) =>
      (!seller || s.sold_by === seller)
      && (!payment || (s.payment_method ?? "cash") === payment)
      && (!needle || [s.item_name, searchableName(s.size), searchableName(s.color), s.payment_other].some((x) => x?.toLowerCase().includes(needle))));
  }, [sales, q, seller, payment]);
  const valid = useMemo(() => matching.filter((s) => !s.voided_at), [matching]);
  const voided = matching.filter((s) => s.voided_at);

  const list = useMemo(() => {
    const rows = matching.filter((s) => status === "all" || (status === "voided" ? !!s.voided_at : !s.voided_at));
    const by: Record<Sort, (a: Sale, b: Sale) => number> = {
      newest: (a, b) => b.created_at.localeCompare(a.created_at),
      oldest: (a, b) => a.created_at.localeCompare(b.created_at),
      highest: (a, b) => b.total_cents - a.total_cents,
      lowest: (a, b) => a.total_cents - b.total_cents,
    };
    return [...rows].sort(by[sort]);
  }, [matching, status, sort]);

  const total = valid.reduce((n, s) => n + s.total_cents, 0);
  const units = valid.reduce((n, s) => n + s.quantity, 0);
  const cashTotal = valid.reduce((n, s) => n + cashOf(s), 0);
  const creditTotal = valid.reduce((n, s) => n + creditOf(s), 0);
  const otherTotal = valid.reduce((n, s) => n + otherOf(s), 0);
  // "Other" totals per method name (Bit, bank transfer…).
  const otherByName = [...valid.filter((s) => otherOf(s) > 0).reduce((m, s) => {
    const k = s.payment_other?.trim() || "—";
    return m.set(k, (m.get(k) ?? 0) + otherOf(s));
  }, new Map<string, number>())];
  const avg = valid.length ? Math.round(total / valid.length) : 0;

  const go = (patch: { store?: string; range?: SalesRange }) => {
    setChosen(patch);
    const p = new URLSearchParams();
    const merged = { store: store ?? "", range, ...patch };
    // Always send store (empty = all stores) so the active-store default doesn't override a choice.
    p.set("store", merged.store);
    p.set("range", merged.range);
    startReload(() => router.push(`/sales?${p}`));
  };
  const filtersOn = q || seller || payment || status !== "active";
  const clear = () => { setQ(""); setSeller(""); setPayment(""); setStatus("active"); };

  const tile = (label: string, value: string, sub?: string) => (
    <div className="rounded-lg border border-border bg-background p-3">
      <div className="text-xs break-words text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      {sub && <div className="text-xs tabular-nums text-muted-foreground">{sub}</div>}
    </div>
  );

  return (
    <div aria-busy={reloading || undefined} className="grid grid-cols-1 gap-4">
      <h1 className="text-2xl font-semibold">{t("nav.sales")}</h1>

      {/* Period + store (reloads) */}
      <div className="grid gap-2">
        {stores.length > 1 && (
          <div className="-mx-1 min-w-0 max-w-full overflow-x-auto px-1 pb-1">
            <div className="w-max">
            <SegmentedControl
              size="lg"
              label={t("dashboard.store")}
              value={shownStore || ALL_STORES}
              onChange={(v) => go({ store: v === ALL_STORES ? "" : v })}
            >
              <SegmentedControlItem value={ALL_STORES} label={t("common.allStores")} />
              {stores.map((s) => <SegmentedControlItem key={s.id} value={s.id} label={s.name} />)}
            </SegmentedControl>
            </div>
          </div>
        )}
        <div className="-mx-1 min-w-0 max-w-full overflow-x-auto px-1 pb-1">
          <div className="w-max">
          <SegmentedControl
            size="lg"
            label={t("salesChart.period")}
            value={shownRange}
            onChange={(v) => go({ range: v as SalesRange })}
          >
            {(Object.keys(SALES_RANGES) as SalesRange[]).map((r) => (
              <SegmentedControlItem key={r} value={r} label={t(`sales.range_${r}`)} />
            ))}
          </SegmentedControl>
          </div>
        </div>
      </div>

      {/* Refine (instant) */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-[1fr_auto_auto_auto_auto] lg:items-center">
        <div className="relative col-span-2 lg:col-span-1">
          <Search className="absolute start-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("sales.searchPlaceholder")} className="ps-10" />
        </div>
        <NativeSelect value={seller} onChange={(e) => setSeller(e.target.value)} aria-label={t("sales.seller")} className="h-12">
          <option value="">{t("sales.allSellers")}</option>
          {sellers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </NativeSelect>
        <NativeSelect value={payment} onChange={(e) => setPayment(e.target.value as PaymentMethod | "")} aria-label={t("sales.paymentFilter")} className="h-12">
          <option value="">{t("sales.allPayments")}</option>
          {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{t(`payment.${m}`)}</option>)}
        </NativeSelect>
        <NativeSelect value={status} onChange={(e) => setStatus(e.target.value as Status)} aria-label={t("sales.statusFilter")} className="h-12">
          <option value="active">{t("sales.status_active")}</option>
          <option value="voided">{t("sales.status_voided")}</option>
          <option value="all">{t("sales.status_all")}</option>
        </NativeSelect>
        <NativeSelect value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label={t("sales.sort")} className="h-12">
          <option value="newest">{t("sales.sort_newest")}</option>
          <option value="oldest">{t("sales.sort_oldest")}</option>
          <option value="highest">{t("sales.sort_highest")}</option>
          <option value="lowest">{t("sales.sort_lowest")}</option>
        </NativeSelect>
      </div>

      {/* Everything below the filters dims while a period/store reload lands. */}
      <div className={`grid gap-4 transition-opacity ${reloading ? "pointer-events-none opacity-50" : ""}`}>
        <div className="flex flex-wrap items-center gap-3">
          <Button asChild variant="outline" size="sm">
            <Link href={`/sales/restock?${new URLSearchParams({ store: shownStore, period: shownRange })}`} data-testid="sold-restock-link">
              <PackagePlus className="size-5" strokeWidth={1.5} aria-hidden /> {t("soldRestock.button")}
            </Link>
          </Button>
          <SalesExport rows={list} storeNames={storeName} peopleNames={peopleNames}
            scope={`${shownStore ? storeName.get(shownStore) ?? "" : t("common.allStores")} · ${t(`sales.range_${shownRange}`)}`}
            filters={[
              ...(q.trim() ? [`“${q.trim()}”`] : []),
              ...(seller ? [`${t("sales.seller")}: ${peopleNames[seller] ?? "—"}`] : []),
              ...(payment ? [t(`payment.${payment}`)] : []),
              ...(status !== "active" ? [t(`sales.status_${status}`)] : []),
            ]} />
          {filtersOn && (
            <Button variant="ghost" size="sm" onClick={clear}>
              <X className="size-5" strokeWidth={1.5} aria-hidden /> {t("sales.clearFilters")}
            </Button>
          )}
        </div>

        <UnmatchedPayments events={unmatched} terminalNames={terminalNames} />
        {isOwner && (
          <Link href="/sales/import" className="inline-flex min-h-11 w-fit items-center gap-1.5 text-sm font-medium text-muted-foreground underline-offset-4 hover:underline">
            <FileUp className="size-5" strokeWidth={1.5} aria-hidden /> {t("cardImport.button")}
          </Link>
        )}

        {/* The list comes first; the rest folds away. */}
        <CollapsibleSection
          storageKey="sales-list"
          title={t("sales.allSales")}
          summary={`${formatMoney(total)} · ${t("sales.countSales", { count: valid.length })}`}
        >
          {list.length === 0 ? (
            <EmptyState
              isCompact
              title={sales.length === 0 ? t("sales.empty") : t("inventory.noMatch")}
              icon={<Search className="size-5" strokeWidth={1.5} aria-hidden />}
              actions={filtersOn ? (
                <Button variant="outline" size="sm" onClick={clear}>
                  <X className="size-5" strokeWidth={1.5} aria-hidden /> {t("sales.clearFilters")}
                </Button>
              ) : undefined}
            />
          ) : (
            <>
              <ul className="-mx-4 -my-3 divide-y divide-border">
                {list.slice(0, limit).map((s) => {
                  const v = names.variant(s.size, s.color);
                  const label = `${s.quantity} × ${s.item_name}${v ? ` (${v})` : ""}`;
                  return (
                    <li key={s.id} className="grid gap-1.5 px-4 py-3" data-testid="sale-row">
                      {/* Full name, size and color: never cut off. */}
                      <div className="flex items-start gap-3">
                        <div className={`min-w-0 flex-1 break-words ${s.voided_at ? "line-through text-muted-foreground" : ""}`}>
                          <div className="font-medium"><span className="tabular-nums">{s.quantity} ×</span> <bdi>{s.item_name}</bdi></div>
                          {v && <div className="text-sm text-muted-foreground" data-testid="sale-variant"><bdi>{v}</bdi></div>}
                        </div>
                        <div className="shrink-0 text-end">
                          <div className="font-semibold tabular-nums">{formatMoney(s.total_cents)}</div>
                          {s.quantity > 1 && <div className="text-xs tabular-nums text-muted-foreground">{t("sales.each", { price: formatMoney(s.unit_price_cents) })}</div>}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1 text-sm text-muted-foreground">
                          <LocalTime iso={s.created_at} /> · <bdi>{storeName.get(s.store_id)}</bdi> · <bdi>{peopleNames[s.sold_by] ?? "—"}</bdi>
                          {s.voided_at && (editedRefs.has(s.cart_id ?? s.id) && !s.edited_at
                            ? <span className="font-medium">· {t("saleChange.replaced")}</span>
                            : <span className="font-medium text-destructive">· {t("sales.voided")}</span>)}
                          {!s.voided_at && s.edited_at && <span className="font-medium">· {t("saleChange.edited")}</span>}
                          {!s.voided_at && (s.refunded_qty ?? 0) > 0 && <span className="font-medium text-brand-olive">· {t("saleChange.refundedQty", { count: s.refunded_qty ?? 0 })}</span>}
                          <PaymentBadge method={s.payment_method} cashCents={s.cash_cents} creditCents={s.credit_cents} otherCents={s.other_cents} otherName={s.payment_other} showAmounts className="ms-1" />
                        </div>
                        <div className="ms-auto flex shrink-0 flex-wrap items-center gap-2">
                          {receiptsOn && !s.voided_at && (
                            <ReceiptButton saleRef={s.cart_id ?? s.id} receipt={receipts[s.cart_id ?? s.id]} totalLabel={formatMoney(s.total_cents)} />
                          )}
                          <SaleProofButton sale={s} label={label} />
                          {!s.voided_at && <SaleChangeButton saleRef={s.cart_id ?? s.id} isOwner={isOwner} />}
                          {!s.voided_at && (
                            <SaleRowActions saleId={s.id} label={label} isOwner={isOwner} pendingRequest={pendingSet.has(s.id)} />
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                <span className="text-sm tabular-nums text-muted-foreground">{t("sales.showingOf", { shown: Math.min(limit, list.length), count: list.length })}</span>
                {list.length > limit && (
                  <Button variant="outline" size="sm" onClick={() => setLimit((n) => n + PAGE)}>{t("sales.showMore")}</Button>
                )}
              </div>
            </>
          )}
        </CollapsibleSection>

        {shownRefunds.length > 0 && (
          <CollapsibleSection
            storageKey="sales-refunds"
            title={t("saleChange.refundsTitle")}
            summary={`−${formatMoney(refundTotal)} · ${t("saleChange.refundsCount", { count: shownRefunds.length })} · ${t("saleChange.net", { amount: formatMoney(total - refundTotal) })}`}
          >
            <ul className="-mx-4 -my-3 divide-y divide-border">
              {shownRefunds.map((r) => {
                const v = names.variant(r.size, r.color);
                return (
                  <li key={r.id} className="flex items-center gap-3 px-4 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="break-words font-medium"><span className="tabular-nums">{r.quantity} ×</span> <bdi>{r.item_name}</bdi></div>
                      {v && <div className="break-words text-sm text-muted-foreground"><bdi>{v}</bdi></div>}
                      <div className="flex flex-wrap items-center gap-x-1 text-sm text-muted-foreground">
                        <LocalTime iso={r.created_at} /> · <bdi>{storeName.get(r.store_id)}</bdi> · <bdi>{peopleNames[r.refunded_by ?? ""] ?? "—"}</bdi>
                        · {r.method === "other" ? r.payment_other : t(`payment.${r.method}`)}
                        {r.reason && <span className="italic">· {r.reason}</span>}
                      </div>
                    </div>
                    <div className="shrink-0 font-semibold tabular-nums text-destructive">−{formatMoney(r.amount_cents)}</div>
                  </li>
                );
              })}
            </ul>
          </CollapsibleSection>
        )}

        <CollapsibleSection storageKey="sales-summary" title={t("sales.summary")}>
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {tile(t("sales.revenue"), formatMoney(total))}
              {tile(t("sales.units"), String(units))}
              {tile(t("salesChart.salesCount"), String(valid.length))}
              {tile(t("sales.avgSale"), formatMoney(avg))}
              {refundTotal > 0 && tile(t("saleChange.refundsTitle"), `−${formatMoney(refundTotal)}`, t("saleChange.net", { amount: formatMoney(total - refundTotal) }))}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="inline-flex items-center gap-1"><PaymentBadge method="cash" /> <span className="font-semibold tabular-nums">{formatMoney(cashTotal)}</span></span>
              <span className="inline-flex items-center gap-1"><PaymentBadge method="credit" /> <span className="font-semibold tabular-nums">{formatMoney(creditTotal)}</span></span>
              {otherTotal > 0 && otherByName.map(([name, cents]) => (
                <span key={name} className="inline-flex items-center gap-1"><PaymentBadge method="other" otherName={name} /> <span className="font-semibold tabular-nums">{formatMoney(cents)}</span></span>
              ))}
              {voided.length > 0 && (
                <span className="tabular-nums text-muted-foreground">
                  {t("sales.voidedSummary", { count: voided.length, amount: formatMoney(voided.reduce((n, s) => n + s.total_cents, 0)) })}
                </span>
              )}
            </div>
          </div>
        </CollapsibleSection>

        <CollapsibleSection storageKey="sales-chart" title={t("sales.overTime")}>
          <SalesChart key={range} sales={valid} range={range} asOf={asOf} />
        </CollapsibleSection>

        <CollapsibleSection storageKey="sales-breakdowns" title={t("sales.breakdowns")} defaultOpen={false}>
          <PieBreakdown sales={valid} peopleNames={peopleNames} storeNames={storeName} showStores={!store && stores.length > 1} />
        </CollapsibleSection>
      </div>
    </div>
  );
}
