"use client";
import { matchesSearch } from "@/lib/normalize";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useLoadingWhile } from "@/lib/nav-progress";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { CalendarDays, Check, ChevronDown, FileUp, PackagePlus, Plus, Search, SlidersHorizontal, X } from "lucide-react";
import { EmptyState } from "@astryxdesign/core/EmptyState";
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
import { formatMoney } from "@/lib/format";
import { PAYMENT_METHODS, type PaymentMethod, type Sale } from "@/lib/types";
import type { SalesRange } from "@/lib/sales-range";
import type { SalesSummary } from "@/lib/sales-summary";
import { useLang, useT } from "@/i18n/client";
import { DateRangeSheet, type DateChoice } from "@/components/sales/date-range-sheet";
import { useNames } from "@/lib/use-names";
import { searchableName } from "@/lib/color-names";
import { cn } from "@/lib/utils";

type Status = "active" | "voided" | "all";
type Sort = "newest" | "oldest" | "highest" | "lowest";
const PAGE = 15;
/** Filter choices stick on this device: leaving and coming back keeps them. */
const FILTER_KEY = "binventory-sales-filters";
type SavedFilters = { range?: SalesRange; from?: string; to?: string; store?: string; seller?: string; payment?: PaymentMethod | ""; status?: Status; sort?: Sort; q?: string };

const cashOf = (s: Sale) => s.cash_cents ?? (s.payment_method === "credit" || s.payment_method === "other" ? 0 : s.total_cents);
const creditOf = (s: Sale) => s.credit_cents ?? (s.payment_method === "credit" ? s.total_cents : 0);
const otherOf = (s: Sale) => s.other_cents ?? (s.payment_method === "other" ? s.total_cents : 0);

export function SalesView({
  sales, stores, peopleNames, pendingVoidIds, isOwner, range, from, to, store, asOf, unmatched = [], terminalNames = {},
  receipts = {}, receiptsOn = false, refunds = [], summary, summaryExact = true, truncated = false,
}: {
  sales: Sale[]; stores: { id: string; name: string }[]; peopleNames: Record<string, string>;
  pendingVoidIds: string[]; isOwner: boolean; range: SalesRange; from?: string; to?: string; store?: string; asOf: string;
  /** Card payments waiting to be matched to items (card terminals). */
  unmatched?: PaymentEvent[]; terminalNames?: Record<string, string>;
  /** Receipts by sale reference (cart id, else sale id). */
  receipts?: Record<string, ReceiptInfo>; receiptsOn?: boolean;
  /** Refunds made in the period (by when the money went back). */
  refunds?: SaleRefund[];
  /** Whole-period totals/chart buckets from SQL (BIN-14). Used while no
      search/seller/payment filter is on; filters apply to shipped rows. */
  summary?: SalesSummary;
  /** False only pre-migration with a period over the shipped cap. */
  summaryExact?: boolean;
  /** Period has more sales than the shipped rows. */
  truncated?: boolean;
}) {
  const names = useNames();
  const t = useT();
  const lang = useLang();
  const router = useRouter();
  // Period and store reload the page: show the choice straight away and dim the old figures meanwhile.
  const [reloading, startReload] = useTransition();
  const [chosen, setChosen] = useState<{ store?: string; range?: SalesRange; from?: string; to?: string }>({});
  const [datesOpen, setDatesOpen] = useState(false);
  useLoadingWhile(reloading);
  const shownRange = reloading && chosen.range ? chosen.range : range;
  const shownStore = reloading && chosen.store !== undefined ? chosen.store : store ?? "";
  const shownFrom = reloading && chosen.from !== undefined ? chosen.from : from;
  const shownTo = reloading && chosen.to !== undefined ? chosen.to : to;
  const fmtDay = (d: string) => { const [y, m, dd] = d.split("-").map(Number);
    return new Date(y, m - 1, dd).toLocaleDateString(lang === "he" ? "he-IL" : "en-GB", { day: "numeric", month: "short" }); };
  const periodLabel = shownFrom && shownTo
    ? (shownFrom === shownTo ? fmtDay(shownFrom) : `${fmtDay(shownFrom)} – ${fmtDay(shownTo)}`)
    : t(`sales.range_${shownRange}`);
  const isToday = !shownFrom && shownRange === "today";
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
  const [menuOpen, setMenuOpen] = useState(false);
  const searchParams = useSearchParams();
  const restored = useRef(false);

  // Restore saved filters once. Explicit link params win over saved choices;
  // a bare /sales visit reopens exactly where Rob left it (first time: Today).
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    let saved: SavedFilters = {};
    try { saved = JSON.parse(window.localStorage.getItem(FILTER_KEY) ?? "{}") as SavedFilters; } catch { /* ignore */ }
    if (saved.q) setQ(saved.q);
    if (saved.seller) setSeller(saved.seller);
    if (saved.payment) setPayment(saved.payment);
    if (saved.status) setStatus(saved.status);
    if (saved.sort) setSort(saved.sort);
    const linkHasChoice = searchParams.has("range") || searchParams.has("store") || searchParams.has("from");
    // A saved store is deliberately not restored: Sales opens on the
    // top-bar store (owners can diverge with the store filter from there;
    // employees have no store filter and always follow the top bar).
    if (!linkHasChoice && ((saved.range && saved.range !== range) || saved.from)) {
      const p = new URLSearchParams();
      p.set("store", store ?? "");
      p.set("range", saved.range ?? range);
      if (saved.from && saved.to) { p.set("from", saved.from); p.set("to", saved.to); }
      router.replace(`/sales?${p}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist choices for the next visit (store excluded: see above).
  useEffect(() => {
    if (!restored.current) return;
    try {
      window.localStorage.setItem(FILTER_KEY, JSON.stringify({
        range: shownRange, from: shownFrom, to: shownTo, seller, payment, status, sort, q,
      } satisfies SavedFilters));
    } catch { /* ignore */ }
  }, [shownRange, shownFrom, shownTo, seller, payment, status, sort, q]);

  const sellers = useMemo(
    () => Array.from(new Set(sales.map((s) => s.sold_by)))
      .map((id) => ({ id, name: peopleNames[id] ?? "—" }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    [sales, peopleNames],
  );

  // Everything except status: totals and the chart always use non-voided sales.
  const matching = useMemo(() => {
    return sales.filter((s) =>
      (!seller || s.sold_by === seller)
      && (!payment || (s.payment_method ?? "cash") === payment)
      && matchesSearch(q, [s.item_name, searchableName(s.size), searchableName(s.color), s.payment_other]));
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

  const unfiltered = !q && !seller && !payment;
  const whole = unfiltered ? summary : undefined;
  const total = whole ? whole.total_cents : valid.reduce((n, s) => n + s.total_cents, 0);
  const saleCount = whole ? whole.count : valid.length;
  const units = whole ? whole.units : valid.reduce((n, s) => n + s.quantity, 0);
  const cashTotal = whole ? whole.cash_cents : valid.reduce((n, s) => n + cashOf(s), 0);
  const creditTotal = whole ? whole.credit_cents : valid.reduce((n, s) => n + creditOf(s), 0);
  const otherTotal = whole ? whole.other_cents : valid.reduce((n, s) => n + otherOf(s), 0);
  // "Other" totals per method name (Bit, bank transfer…).
  const otherByName = whole
    ? whole.other_by_name.map((x) => [x.name, x.cents] as [string, number])
    : [...valid.filter((s) => otherOf(s) > 0).reduce((m, s) => {
    const k = s.payment_other?.trim() || "—";
    return m.set(k, (m.get(k) ?? 0) + otherOf(s));
  }, new Map<string, number>())];
  const avg = saleCount ? Math.round(total / saleCount) : 0;

  const go = (patch: { store?: string; range?: SalesRange; from?: string; to?: string }) => {
    setChosen(patch);
    const p = new URLSearchParams();
    const merged = { store: store ?? "", range, from, to, ...patch };
    // Always send store (empty = all stores) so the active-store default doesn't override a choice.
    p.set("store", merged.store);
    p.set("range", merged.range);
    if (merged.from && merged.to) { p.set("from", merged.from); p.set("to", merged.to); }
    startReload(() => router.push(`/sales?${p}`));
  };
  const applyDates = (choice: DateChoice) => {
    if ("range" in choice) go({ range: choice.range, from: undefined, to: undefined });
    else go({ from: choice.from, to: choice.to });
  };
  const filtersOn = q || seller || payment || status !== "active";
  // Non-default choices, shown as removable chips; the badge counts these.
  const deviations: { key: string; label: string; clear: () => void }[] = [
    ...(!isToday ? [{ key: "range", label: periodLabel, clear: () => go({ range: "today", from: undefined, to: undefined }) }] : []),
    ...(seller ? [{ key: "seller", label: peopleNames[seller] ?? "—", clear: () => setSeller("") }] : []),
    ...(payment ? [{ key: "payment", label: t(`payment.${payment}`), clear: () => setPayment("") }] : []),
    ...(status !== "active" ? [{ key: "status", label: t(`sales.status_${status}`), clear: () => setStatus("active") }] : []),
    ...(sort !== "newest" ? [{ key: "sort", label: t(`sales.sort_${sort}`), clear: () => setSort("newest") }] : []),
  ];
  const resetFilters = () => {
    setQ(""); setSeller(""); setPayment(""); setStatus("active"); setSort("newest");
    if (!isToday) go({ range: "today", from: undefined, to: undefined });
  };
  const clear = resetFilters;

  const tile = (label: string, value: string, sub?: string) => (
    <div className="rounded-lg border border-border bg-background p-3">
      <div className="text-xs break-words text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      {sub && <div className="text-xs tabular-nums text-muted-foreground">{sub}</div>}
    </div>
  );

  const pickRow = (selected: boolean, label: React.ReactNode, onPick: () => void, testId?: string) => (
    <button key={testId ?? String(label)} type="button" onClick={onPick} aria-pressed={selected} data-testid={testId}
      className="press flex min-h-11 w-full items-center gap-3 border-b border-brand-sand/70 px-3 py-2 text-start text-base last:border-b-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className="grid w-5 shrink-0 place-items-center text-primary">{selected && <Check className="size-5" strokeWidth={2.5} aria-hidden />}</span>
      <span className={cn("min-w-0 flex-1 break-words", selected && "font-semibold text-brand-ink")}>{label}</span>
    </button>
  );
  const menuGroup = (title: string, children: React.ReactNode) => (
    <div>
      <h2 className="px-1 pb-1.5 pt-3 text-[0.8125rem] font-semibold uppercase tracking-wide text-brand-section">{title}</h2>
      <div className="overflow-hidden rounded-xl bg-background">{children}</div>
    </div>
  );

  return (
    <div aria-busy={reloading || undefined} className="grid grid-cols-1 gap-3">
      {/* Header: title, store, Sell pill (replaces the floating button here) */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[2.125rem] font-bold leading-tight tracking-tight text-brand-ink">{t("nav.sales")}</h1>
          {isOwner && stores.length > 1 ? (
            <button type="button" onClick={() => setMenuOpen((o) => !o)} aria-expanded={menuOpen}
              className="press flex min-h-8 w-fit max-w-full items-center gap-0.5 rounded-md text-[0.9375rem] font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span className="truncate"><bdi>{shownStore && storeName.has(shownStore) ? storeName.get(shownStore) : t("common.allStores")}</bdi></span>
              <ChevronDown className="size-4 shrink-0 rtl:-scale-x-100" strokeWidth={2} aria-hidden />
            </button>
          ) : (
            <p className="truncate text-[0.9375rem] font-semibold text-primary"><bdi>{shownStore && storeName.has(shownStore) ? storeName.get(shownStore) : stores.length > 1 ? t("common.allStores") : stores[0]?.name}</bdi></p>
          )}
        </div>
        <button type="button" onClick={() => router.push("/sell")} data-testid="sales-sell-pill"
          className="press mt-1 flex min-h-11 shrink-0 items-center gap-1 rounded-full bg-brand-yellow px-4 text-[0.9375rem] font-bold text-brand-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Plus className="size-4" strokeWidth={2.5} aria-hidden /> {t("quickSell.button")}
        </button>
      </div>

      {/* Big summary: always matches the filtered list below */}
      <div className={reloading ? "opacity-50 transition-opacity" : "transition-opacity"}>
        <p className="text-[2.5rem] font-extrabold leading-none tracking-tight text-brand-ink tabular-nums" data-testid="sales-big-total">{formatMoney(total)}</p>
        <p className="mt-1.5 text-[0.9375rem] tabular-nums text-brand-meta" data-testid="sales-big-sub">
          {periodLabel} · {t("sales.countSales", { count: saleCount })} · {t("sales.avgShort", { amount: formatMoney(avg) })}
        </p>
        {truncated && (
          <p className="mt-1 text-[0.8125rem] text-brand-meta" data-testid="sales-truncated-note">
            {t(summaryExact ? "sales.truncatedNote" : "sales.truncatedNotePartial", { count: sales.length })}
          </p>
        )}
      </div>

      {/* Slim toolbar: period pill, search, filter button with badge */}
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => setDatesOpen(true)} aria-haspopup="dialog" data-testid="sales-period-pill"
          className="press flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-primary px-4 text-base font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <CalendarDays className="size-4" strokeWidth={2} aria-hidden />
          <bdi>{periodLabel}</bdi>
          <ChevronDown className="size-4" strokeWidth={2.5} aria-hidden />
        </button>
        <div className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl bg-brand-sand px-3">
          <Search className="size-5 shrink-0 text-brand-meta" strokeWidth={1.75} aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("sales.searchPlaceholder")}
            aria-label={t("sales.searchPlaceholder")} data-testid="sales-search"
            className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-brand-meta" />
          {q && (
            <button type="button" onClick={() => setQ("")} aria-label={t("sales.clearFilters")}
              className="press grid size-8 shrink-0 place-items-center rounded-full text-brand-meta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <X className="size-4" strokeWidth={2} aria-hidden />
            </button>
          )}
        </div>
        <button type="button" onClick={() => setMenuOpen((o) => !o)} aria-expanded={menuOpen}
          aria-label={t("sales.filters")} data-testid="sales-filter-button"
          className="press relative grid size-11 shrink-0 place-items-center rounded-full bg-brand-yellow text-brand-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <SlidersHorizontal className="size-5" strokeWidth={2} aria-hidden />
          {deviations.length > 0 && (
            <span data-testid="sales-filter-badge"
              className="absolute -end-1 -top-1 grid size-5 place-items-center rounded-full bg-brand-ink text-xs font-extrabold tabular-nums text-brand-yellow">
              {deviations.length}
            </span>
          )}
        </button>
      </div>

      {/* Active filters as removable chips + reset */}
      {deviations.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" data-testid="sales-active-chips">
          {deviations.map((d) => (
            <button key={d.key} type="button" onClick={d.clear} data-testid={`sales-chip-${d.key}`}
              aria-label={`${t("sales.clearFilters")}: ${d.label}`}
              className="press flex min-h-9 items-center gap-1.5 rounded-full bg-brand-ink px-3 text-sm font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <bdi>{d.label}</bdi>
              <X className="size-3.5 text-brand-yellow" strokeWidth={2.5} aria-hidden />
            </button>
          ))}
          <button type="button" onClick={resetFilters} data-testid="sales-reset-chips"
            className="press min-h-9 rounded-full px-2 text-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {t("sales.resetFilters")}
          </button>
        </div>
      )}

      {/* Hidden filter menu */}
      {menuOpen && (
        <div className="rounded-2xl bg-card p-3 shadow-[0_10px_30px_rgba(19,63,46,0.16)]" data-testid="sales-filter-menu">
          <h2 className="px-1 pb-1.5 text-[0.8125rem] font-semibold uppercase tracking-wide text-brand-section">{t("salesChart.period")}</h2>
          <button type="button" onClick={() => { setMenuOpen(false); setDatesOpen(true); }} data-testid="sales-period-change"
            className="press flex min-h-12 w-full items-center gap-2 rounded-xl bg-brand-sand px-3 text-base font-semibold text-brand-ink">
            <CalendarDays className="size-5 text-primary" strokeWidth={1.5} aria-hidden />
            <bdi className="flex-1 text-start">{periodLabel}</bdi>
            <ChevronDown className="size-4 -rotate-90 rtl:rotate-90" strokeWidth={2} aria-hidden />
          </button>

          {isOwner && stores.length > 1 && menuGroup(t("dashboard.store"), <>
            {pickRow(!shownStore, t("common.allStores"), () => go({ store: "" }))}
            {stores.map((s) => pickRow(shownStore === s.id, <bdi>{s.name}</bdi>, () => go({ store: s.id }), `sales-store-${s.id}`))}
          </>)}

          {menuGroup(t("sales.paymentFilter"), <>
            {pickRow(!payment, t("sales.allPayments"), () => setPayment(""))}
            {PAYMENT_METHODS.map((m) => pickRow(payment === m, t(`payment.${m}`), () => setPayment(m), `sales-payment-${m}`))}
          </>)}

          {menuGroup(t("sales.seller"), (
            <div className="max-h-56 overflow-y-auto">
              {pickRow(!seller, t("sales.allSellers"), () => setSeller(""))}
              {sellers.map((s) => pickRow(seller === s.id, <bdi>{s.name}</bdi>, () => setSeller(s.id), `sales-seller-${s.id}`))}
            </div>
          ))}

          {menuGroup(t("sales.statusFilter"), <>
            {(["active", "voided", "all"] as Status[]).map((st) =>
              pickRow(status === st, t(`sales.status_${st}`), () => setStatus(st), `sales-status-${st}`))}
          </>)}

          {menuGroup(t("sales.sort"), <>
            {(["newest", "oldest", "highest", "lowest"] as Sort[]).map((so) =>
              pickRow(sort === so, t(`sales.sort_${so}`), () => setSort(so), `sales-sort-${so}`))}
          </>)}

          <div className="mt-3 grid grid-cols-2 gap-2">
            <Button asChild variant="secondary" className="min-h-11">
              <Link href={`/sales/restock?${new URLSearchParams({ store: shownStore, period: shownRange })}`} data-testid="sold-restock-link">
                <PackagePlus className="size-5" strokeWidth={1.5} aria-hidden /> {t("soldRestock.button")}
              </Link>
            </Button>
            <div className="[&>button]:min-h-11 [&>button]:w-full"><SalesExport rows={list} storeNames={storeName} peopleNames={peopleNames}
              scope={`${shownStore ? storeName.get(shownStore) ?? "" : t("common.allStores")} · ${periodLabel}`}
              filters={[
                ...(q.trim() ? [`“${q.trim()}”`] : []),
                ...(seller ? [`${t("sales.seller")}: ${peopleNames[seller] ?? "—"}`] : []),
                ...(payment ? [t(`payment.${payment}`)] : []),
                ...(status !== "active" ? [t(`sales.status_${status}`)] : []),
              ]} /></div>
          </div>

          <button type="button" onClick={resetFilters} data-testid="sales-reset-menu"
            className="press mt-2 min-h-11 w-full rounded-xl text-base font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {t("sales.resetFilters")}
          </button>
          <button type="button" onClick={() => setMenuOpen(false)} data-testid="sales-menu-done"
            className="press min-h-12 w-full rounded-xl bg-primary text-base font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {t("sales.showCount", { count: list.length })}
          </button>
        </div>
      )}

      <DateRangeSheet open={datesOpen} onClose={() => setDatesOpen(false)}
        range={shownRange} from={shownFrom} to={shownTo} onApply={applyDates} />

      {/* Everything below dims while a period/store reload lands. */}
      <div className={`grid gap-4 transition-opacity ${reloading ? "pointer-events-none opacity-50" : ""}`}>
        <UnmatchedPayments events={unmatched} terminalNames={terminalNames} />
        {isOwner && (
          <Link href="/sales/import" className="inline-flex min-h-11 w-fit items-center gap-1.5 text-sm font-medium text-muted-foreground underline-offset-4 hover:underline">
            <FileUp className="size-5" strokeWidth={1.5} aria-hidden /> {t("cardImport.button")}
          </Link>
        )}

        {/* The list comes first; the rest folds away. */}
        <section className="min-w-0 overflow-hidden rounded-2xl bg-card" data-testid="sales-list">
          <h2 className="flex flex-wrap items-center gap-x-2 px-4 pb-1 pt-3">
            <span className="font-semibold text-brand-ink">{t("sales.allSales")}</span>
            <span className="ms-auto text-sm tabular-nums text-brand-meta">{formatMoney(total)} · {t("sales.countSales", { count: saleCount })}</span>
          </h2>
          {list.length === 0 ? (
            <div className="px-4 pb-4"><EmptyState
              isCompact
              title={sales.length === 0 ? t("sales.empty") : t("inventory.noMatch")}
              icon={<Search className="size-5" strokeWidth={1.5} aria-hidden />}
              actions={filtersOn ? (
                <Button variant="outline" size="sm" onClick={clear}>
                  <X className="size-5" strokeWidth={1.5} aria-hidden /> {t("sales.clearFilters")}
                </Button>
              ) : undefined}
            /></div>
          ) : (
            <>
              <ul className="divide-y divide-brand-sand/70">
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
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-brand-sand/70 px-4 py-3">
                <span className="text-sm tabular-nums text-muted-foreground">{t("sales.showingOf", { shown: Math.min(limit, list.length), count: list.length })}</span>
                {list.length > limit && (
                  <Button variant="outline" size="sm" onClick={() => setLimit((n) => n + PAGE)}>{t("sales.showMore")}</Button>
                )}
              </div>
            </>
          )}
        </section>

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

        {(valid.length > 0 || saleCount > 0) && (<>
        <CollapsibleSection storageKey="sales-summary" title={t("sales.summary")}>
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {tile(t("sales.revenue"), formatMoney(total))}
              {tile(t("sales.units"), String(units))}
              {tile(t("salesChart.salesCount"), String(saleCount))}
              {tile(t("sales.avgSale"), formatMoney(avg))}
              {refundTotal > 0 && tile(t("saleChange.refundsTitle"), `−${formatMoney(refundTotal)}`, t("saleChange.net", { amount: formatMoney(total - refundTotal) }))}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="inline-flex items-center gap-1"><PaymentBadge method="cash" /> <span className="font-semibold tabular-nums">{formatMoney(cashTotal)}</span></span>
              <span className="inline-flex items-center gap-1"><PaymentBadge method="credit" /> <span className="font-semibold tabular-nums">{formatMoney(creditTotal)}</span></span>
              {otherTotal > 0 && otherByName.map(([name, cents]) => (
                <span key={name} className="inline-flex items-center gap-1"><PaymentBadge method="other" otherName={name} /> <span className="font-semibold tabular-nums">{formatMoney(cents)}</span></span>
              ))}
              {(whole ? whole.voided_count : voided.length) > 0 && (
                <span className="tabular-nums text-muted-foreground">
                  {t("sales.voidedSummary", {
                    count: whole ? whole.voided_count : voided.length,
                    amount: formatMoney(whole ? whole.voided_total_cents : voided.reduce((n, s) => n + s.total_cents, 0)),
                  })}
                </span>
              )}
            </div>
          </div>
        </CollapsibleSection>

        <CollapsibleSection storageKey="sales-chart" title={t("sales.overTime")}>
          <SalesChart key={`${range}-${from ?? ""}`} sales={valid} buckets={whole?.buckets} asOf={asOf}
              range={from && to ? (() => { const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
                return days <= 1 ? "today" : days <= 7 ? "7d" : days <= 30 ? "30d" : days <= 90 ? "90d" : "12m"; })() : range} />
        </CollapsibleSection>

        <CollapsibleSection storageKey="sales-breakdowns" title={t("sales.breakdowns")} defaultOpen={false}>
          <PieBreakdown sales={valid} peopleNames={peopleNames} storeNames={storeName} showStores={!store && stores.length > 1} />
        </CollapsibleSection>
        </>)}
      </div>
    </div>
  );
}
