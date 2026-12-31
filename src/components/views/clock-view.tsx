"use client";

import { useEffect, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { Banknote, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ShiftReceiptDialog } from "@/components/time/shift-receipt-dialog";
import { LocalTime } from "@/components/local-time";
import { ClockControls } from "@/components/time/clock-controls";
import { centsToInput, formatMinutes, formatMoney, parseMoneyToCents } from "@/lib/format";
import { useActions } from "@/lib/actions-context";
import type { ShiftWithPay } from "@/lib/time";
import { nextYm } from "@/lib/dates";
import { toReceiptShifts, type ShiftReceiptData } from "@/lib/shift-receipt";
import { cn } from "@/lib/utils";
import { useLang, useLocale, useT } from "@/i18n/client";

export type ReceiptParty = { business: string; employee: string; email?: string | null; timeZone?: string };

/** A sale line, for the shift detail's cash/sales sections. */
export type ShiftSale = {
  id: string; store_id: string; created_at: string; total_cents: number;
  payment_method?: string | null; cash_cents?: number | null;
  payment_other?: string | null; cart_id?: string | null; voided_at?: string | null;
};

const elapsed = (minutes: number) =>
  `${Math.floor(minutes / 60)}:${String(Math.round(minutes % 60)).padStart(2, "0")}`;

const skipKey = (shiftId: string) => `binventory-float-skip:${shiftId}`;

/**
 * Clock screen v3: deep-green clock card, then a menu — cash register first
 * (unfolded after clock-in until saved or skipped), then shift history,
 * which unfolds in place into tappable detail rows. No hours row; the
 * weekly total lives in the history subline.
 */
export function ClockView({
  shifts, openShift, rateCents, stores, storeNames, asOf, month, currentMonth, receipt, sales,
}: {
  shifts: ShiftWithPay[]; openShift?: ShiftWithPay | null; rateCents: number | null;
  /** Stores open for clocking in. */
  stores: { id: string; name: string }[];
  /** Every store, including closed ones, to name past shifts. */
  storeNames?: { id: string; name: string }[];
  asOf: string;
  /** "YYYY-MM" when showing a past month instead of this week. */
  month?: string | null; currentMonth: string; receipt: ReceiptParty;
  /** Sale lines covering these shifts; omit to hide the sales sections. */
  sales?: ShiftSale[];
}) {
  const t = useT();
  const locale = useLocale();
  const lang = useLang();
  const actions = useActions();
  const list = [...shifts].sort((a, b) => b.clock_in.localeCompare(a.clock_in));
  const open = openShift ?? list.find((s) => s.is_open);
  const storeName = new Map((storeNames ?? stores).map((s) => [s.id, s.name]));
  const [receiptFor, setReceiptFor] = useState<ShiftReceiptData | null>(null);
  const [historyOpen, setHistoryOpen] = useState(!!month);
  const [detailId, setDetailId] = useState<string | null>(null);
  const floatCents = open?.opening_float_cents ?? null;
  // Unfolded by default after clock-in until the count is saved or skipped.
  const [cashOpen, setCashOpen] = useState(!!open && floatCents == null);
  const [skipped, setSkipped] = useState(false);
  const [cashValue, setCashValue] = useState("");
  const [cashPending, startCash] = useTransition();
  const openId = open?.id;
  useEffect(() => {
    if (!openId || floatCents != null) return;
    // Fresh clock-in while this screen is mounted (BIN-20): the initial
    // state was computed before the shift existed, so unfold now. A saved
    // count (floatCents set) or a remembered skip keeps it folded.
    try {
      if (localStorage.getItem(skipKey(openId))) { setSkipped(true); setCashOpen(false); return; }
    } catch { /* storage unavailable: stay unfolded */ }
    setSkipped(false);
    setCashOpen(true);
  }, [openId, floatCents]);

  const closed = toReceiptShifts(list, (id) => storeName.get(id) ?? "");
  const openReceipt = (ids?: string[]) => {
    const picked = ids ? closed.filter((s) => ids.includes(s.id)) : closed;
    if (picked.length) setReceiptFor({ ...receipt, shifts: picked });
  };
  const monthLabel = (ym: string) =>
    new Date(`${ym}-01T00:00:00Z`).toLocaleDateString(locale, { month: "long", year: "numeric", timeZone: "UTC" });
  const weekMinutes = list.reduce((n, s) => n + Number(s.worked_minutes), 0);
  const weekCents = list.reduce((n, s) => n + Number(s.amount_cents), 0);
  const zone = receipt.timeZone || undefined;
  const dateLine = new Date(asOf).toLocaleDateString(locale, {
    weekday: "long", day: "numeric", month: "long", timeZone: zone,
  });
  const timeNow = new Date(asOf).toLocaleTimeString(locale, {
    hour: "numeric", minute: "2-digit", hourCycle: "h23", timeZone: zone,
  });
  const shortDate = (iso: string) => new Date(iso).toLocaleDateString(locale, {
    weekday: "short", day: "numeric", month: "short", timeZone: zone,
  });

  // Sales tally for the open shift at its store; updates via LiveRefresh.
  const tallySales = open
    ? (sales ?? []).filter(
        (x) => !x.voided_at && x.store_id === open.store_id && x.created_at >= open.clock_in && x.created_at <= asOf,
      )
    : [];
  const tallyCount = new Set(tallySales.map((x) => x.cart_id ?? x.id)).size;
  const tallyTotal = tallySales.reduce((n, x) => n + x.total_cents, 0);
  const tallyCash = tallySales.reduce(
    (n, x) => n + (!x.payment_method || x.payment_method === "cash" ? x.total_cents : x.payment_method === "split" ? Number(x.cash_cents ?? 0) : 0),
    0,
  );

  const toggleCash = () => {
    if (!open) return;
    if (!cashOpen) setCashValue(floatCents != null ? centsToInput(floatCents) : "");
    setCashOpen((v) => !v);
  };
  const saveCash = () => {
    const cents = parseMoneyToCents(cashValue || "x");
    if (!Number.isFinite(cents) || cents < 0) { toast.error(t("errors.INVALID_AMOUNT")); return; }
    startCash(async () => {
      const res = await actions.setOpeningFloat(cents);
      if (res.ok) {
        toast.success(res.message); setCashOpen(false); setSkipped(false);
        if (openId) try { localStorage.removeItem(skipKey(openId)); } catch { /* ignore */ }
      } else toast.error(res.error);
    });
  };
  const skipCash = () => {
    if (openId) try { localStorage.setItem(skipKey(openId), "1"); } catch { /* ignore */ }
    setSkipped(true);
    setCashOpen(false);
  };

  const menuRow = "flex min-h-14 w-full items-center gap-3 px-4 py-3 text-start";
  const menuIcon = "grid size-[34px] shrink-0 place-items-center rounded-[10px]";
  const detail = detailId ? list.find((s) => s.id === detailId) : null;

  if (detail) {
    return (
      <div className="mx-auto grid w-full max-w-md gap-4">
        <ShiftDetail
          shift={detail} store={storeName.get(detail.store_id) ?? ""} employee={receipt.employee}
          sales={sales} asOf={asOf} zone={zone} shortDate={shortDate}
          onBack={() => setDetailId(null)}
          onReceipt={detail.is_open ? undefined : () => openReceipt([detail.id])}
        />
        <ShiftReceiptDialog data={receiptFor} onClose={() => setReceiptFor(null)} />
      </div>
    );
  }

  return (
    <div className="mx-auto grid w-full max-w-md gap-4">
      <div>
        <h1 className="text-[27px] font-bold leading-tight tracking-tight text-brand-ink">{t("nav.clock")}</h1>
        <p className="mt-0.5 text-sm text-muted-foreground"><bdi>{dateLine}</bdi></p>
      </div>

      {/* Deep-green clock card */}
      <section className="rounded-[22px] bg-brand-green-deep p-5 text-white">
        {open ? (
          <>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-mint px-2.5 py-1 text-[12.5px] font-bold text-brand-green-deep">
              <span className="size-2 rounded-full bg-primary" aria-hidden />
              <bdi>{t("clock.onShiftAt", { store: storeName.get(open.store_id) ?? "" })}</bdi>
              · {t("clock.since")} <LocalTime iso={open.clock_in} mode="time" />
            </span>
            <p className="mt-2 text-[44px] font-extrabold leading-[1.1] tracking-tight text-white tabular-nums">
              {elapsed(Number(open.worked_minutes))}
            </p>
            <p className="mb-4 mt-0.5 text-[13.5px] tabular-nums text-brand-mint">
              {t("clock.elapsedMeta")} · {t("clock.earnedThisShift")} {formatMoney(Number(open.amount_cents))}
              {open.hourly_rate_cents_snapshot > 0 && <>{" · "}{t("clock.atRate", { rate: formatMoney(open.hourly_rate_cents_snapshot) })}</>}
            </p>
          </>
        ) : (
          <>
            <p className="text-[13px] font-semibold text-brand-mint">{t("clock.notClockedIn")}</p>
            <p className="text-[44px] font-extrabold leading-[1.1] tracking-tight text-white tabular-nums" suppressHydrationWarning>{timeNow}</p>
            <p className="mb-4 mt-0.5 text-[13.5px] text-brand-mint">{t("clock.countedFromTap")}</p>
          </>
        )}
        {open && sales && (
          <div className="mb-4 border-t border-white/20 pt-3">
            <div className="flex items-end justify-between gap-3">
              <span>
                <span className="block text-[11.5px] font-bold uppercase tracking-wide text-brand-mint">{t("clock.salesThisShift")}</span>
                <span className="block text-[13px] tabular-nums text-brand-mint">{t("clock.salesCount", { count: tallyCount })}</span>
              </span>
              <span className="text-end">
                <span className="block text-[24px] font-extrabold leading-none tabular-nums text-white">{formatMoney(tallyTotal)}</span>
                <span className="mt-1 block text-[12.5px] tabular-nums text-brand-mint">
                  {t("payment.cash")} {formatMoney(tallyCash)} · {t("payment.credit")} {formatMoney(tallyTotal - tallyCash)}
                </span>
              </span>
            </div>
          </div>
        )}
        <ClockControls isOpen={!!open} stores={stores} />
      </section>

      {/* Menu: cash register first, then shift history */}
      <section className="overflow-hidden rounded-[18px] bg-card">
        <div className="border-b border-muted">
          <button
            type="button" aria-expanded={open ? cashOpen : undefined} disabled={!open} onClick={toggleCash}
            className={cn(menuRow, "outline-none transition-colors enabled:hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring")}
          >
            <span className={cn(menuIcon, "bg-brand-pale text-brand-olive")}>
              <Banknote className="size-[17px]" strokeWidth={2} aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15.5px] font-semibold text-brand-ink">{t("clock.cashRegister")}</span>
              <span className="block truncate text-[12.5px] text-muted-foreground">{t("clock.openingCount")}</span>
            </span>
            <span className={cn("shrink-0 text-sm font-semibold tabular-nums", floatCents != null ? "text-brand-green-deep" : "text-muted-foreground")}>
              {!open ? "—" : floatCents != null ? formatMoney(floatCents) : skipped ? t("clock.floatSkipped") : t("clock.floatNotSet")}
            </span>
            {open && (
              <ChevronDown
                className={cn("size-5 shrink-0 text-muted-foreground transition-transform", cashOpen && "rotate-180")}
                strokeWidth={2} aria-hidden
              />
            )}
          </button>
          {open && cashOpen && (
            <div className="grid gap-2.5 px-4 pb-4">
              <p className="text-[13px] text-muted-foreground">{t("clock.floatRowHint")}</p>
              <div className="flex gap-2.5">
                <div className="relative min-w-0 flex-1">
                  <span className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-lg text-muted-foreground">₪</span>
                  <Input
                    value={cashValue} onChange={(e) => setCashValue(e.target.value)}
                    inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" dir="ltr" placeholder="0"
                    aria-label={t("clock.floatLabel")} data-testid="opening-float-input"
                    className="h-[52px] rounded-[15px] bg-background ps-8 text-xl font-bold tabular-nums"
                    onKeyDown={(e) => { if (e.key === "Enter") saveCash(); }}
                  />
                </div>
                <Button
                  size="lg" disabled={cashPending || !cashValue.trim()} onClick={saveCash} aria-busy={cashPending}
                  className="h-[52px] shrink-0 rounded-[14px] px-5 font-bold"
                >
                  {cashPending && <Loader2 className="size-5 animate-spin" strokeWidth={1.5} aria-hidden />}
                  {t("common.save")}
                </Button>
              </div>
              {floatCents == null && (
                <button
                  type="button" onClick={skipCash}
                  className="min-h-11 justify-self-center px-4 text-[15px] font-semibold text-brand-ink outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {t("clock.floatSkip")}
                </button>
              )}
            </div>
          )}
        </div>

        <button
          type="button" aria-expanded={historyOpen} onClick={() => setHistoryOpen((v) => !v)}
          className={cn(menuRow, "outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring")}
        >
          <span className={cn(menuIcon, "bg-brand-mint text-brand-green-deep")}>
            <CalendarDays className="size-[17px]" strokeWidth={2} aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15.5px] font-semibold text-brand-ink">{t("clock.shiftHistory")}</span>
            <span className="block truncate text-[12.5px] tabular-nums text-muted-foreground">
              {month ? monthLabel(month) : t("clock.thisWeek")} · {formatMinutes(weekMinutes, lang)} · {formatMoney(weekCents)}
              {rateCents != null && rateCents > 0 && <> · {t("common.perHour", { rate: formatMoney(rateCents) })}</>}
            </span>
          </span>
          <ChevronDown
            className={cn("size-5 shrink-0 text-muted-foreground transition-transform", historyOpen && "rotate-180")}
            strokeWidth={2} aria-hidden
          />
        </button>

        {historyOpen && (
          <div className="grid gap-2 border-t border-muted px-4 pb-4 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-muted-foreground">
                {month ? t("clock.shiftsIn", { month: monthLabel(month) }) : t("clock.thisWeeksShifts")}
              </h2>
              {month ? (
                <div className="flex items-center gap-1">
                  <Button asChild variant="ghost" size="icon" aria-label={monthLabel(nextYm(month, -1))}>
                    <Link href={`/clock?month=${nextYm(month, -1)}`}><ChevronLeft className="size-5 rtl:rotate-180" strokeWidth={1.5} /></Link>
                  </Button>
                  {month < currentMonth ? (
                    <Button asChild variant="ghost" size="icon" aria-label={monthLabel(nextYm(month))}>
                      <Link href={`/clock?month=${nextYm(month)}`}><ChevronRight className="size-5 rtl:rotate-180" strokeWidth={1.5} /></Link>
                    </Button>
                  ) : <span className="size-11" />}
                </div>
              ) : (
                <Button asChild variant="link" size="sm" className="px-0">
                  <Link href={`/clock?month=${currentMonth}`}>{t("clock.earlierShifts")}</Link>
                </Button>
              )}
            </div>
            {month && (
              <Link href="/clock" className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-primary underline-offset-4 hover:underline">{t("clock.backToWeek")}</Link>
            )}
            {list.length === 0 ? (
              <p className="text-sm text-muted-foreground">{month ? t("clock.noShiftsMonth") : t("clock.noShifts")}</p>
            ) : (
              <>
                <ul className="divide-y divide-border text-sm">
                  {list.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button" onClick={() => setDetailId(s.id)}
                        aria-label={`${t("clock.shiftDetail")}: ${shortDate(s.clock_in)}`}
                        className="flex min-h-14 w-full items-center justify-between gap-2 py-2.5 text-start outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      >
                        <span className="min-w-0">
                          <span className="block font-semibold text-brand-ink"><bdi>{shortDate(s.clock_in)}</bdi></span>
                          <span className="block text-[12.5px] tabular-nums text-muted-foreground">
                            <LocalTime iso={s.clock_in} mode="time" /> – {s.clock_out ? <LocalTime iso={s.clock_out} mode="time" /> : <span className="font-semibold text-primary">{t("clock.now")}</span>}
                            {s.opening_float_cents != null
                              ? <> · {t("clock.openingShown", { amount: formatMoney(s.opening_float_cents) })}</>
                              : s.is_open && skipped ? <> · {t("clock.floatSkippedLower")}</> : null}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          <span className="text-end">
                            <span className="block font-semibold tabular-nums text-brand-ink">{formatMoney(Number(s.amount_cents))}</span>
                            <span className="block text-[12.5px] tabular-nums text-muted-foreground">{formatMinutes(Number(s.worked_minutes), lang)}</span>
                          </span>
                          <ChevronRight className="size-5 shrink-0 text-muted-foreground rtl:rotate-180" strokeWidth={2} aria-hidden />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                <p className="text-center text-xs text-muted-foreground">{t("clock.tapForDetail")}</p>
                {closed.length > 1 && (
                  <Button variant="outline" size="lg" onClick={() => openReceipt()}>
                    <FileText className="size-5" strokeWidth={1.5} aria-hidden /> {t("shiftReceipt.allShifts", { count: closed.length })}
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </section>

      <p className="text-center text-xs text-muted-foreground">
        {t("clock.updated")} <LocalTime iso={asOf} mode="time" /> · {t("clock.refreshNote")}
      </p>
      <ShiftReceiptDialog data={receiptFor} onClose={() => setReceiptFor(null)} />
    </div>
  );
}

function ShiftDetail({
  shift: s, store, employee, sales, asOf, zone, shortDate, onBack, onReceipt,
}: {
  shift: ShiftWithPay; store: string; employee: string; sales?: ShiftSale[];
  asOf: string; zone?: string; shortDate: (iso: string) => string;
  onBack: () => void; onReceipt?: () => void;
}) {
  const t = useT();
  const lang = useLang();
  const [showAllSales, setShowAllSales] = useState(false);
  const end = s.clock_out ?? asOf;
  const inWindow = (sales ?? []).filter(
    (x) => !x.voided_at && x.store_id === s.store_id && x.created_at >= s.clock_in && x.created_at <= end,
  );
  // Group multi-item checkouts into one sale.
  const grouped = new Map<string, { at: string; total: number; cash: number; method: string; other?: string | null }>();
  for (const x of inWindow) {
    const key = x.cart_id ?? x.id;
    const cash = !x.payment_method || x.payment_method === "cash"
      ? x.total_cents
      : x.payment_method === "split" ? Number(x.cash_cents ?? 0) : 0;
    const g = grouped.get(key);
    if (g) { g.total += x.total_cents; g.cash += cash; if (x.created_at > g.at) g.at = x.created_at; }
    else grouped.set(key, { at: x.created_at, total: x.total_cents, cash, method: x.payment_method ?? "cash", other: x.payment_other });
  }
  const saleRows = [...grouped.values()].sort((a, b) => b.at.localeCompare(a.at));
  const salesTotal = saleRows.reduce((n, x) => n + x.total, 0);
  const cashSales = saleRows.reduce((n, x) => n + x.cash, 0);
  const opening = s.opening_float_cents ?? null;

  const fact = (label: string, value: ReactNode) => (
    <div className="flex min-h-12 items-center justify-between gap-3 py-2">
      <span className="text-[15px] font-medium text-muted-foreground">{label}</span>
      <span className="text-end text-[15px] font-semibold tabular-nums text-brand-ink">{value}</span>
    </div>
  );
  const sectionTitle = "text-[12px] font-bold uppercase tracking-wide text-muted-foreground";

  return (
    <>
      <div>
        <button
          type="button" onClick={onBack}
          className="inline-flex min-h-11 items-center gap-1 text-[15px] font-semibold text-brand-green-deep outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronLeft className="size-5 rtl:rotate-180" strokeWidth={2} aria-hidden />
          {t("clock.shiftHistory")}
        </button>
        <h1 className="text-[27px] font-bold leading-tight tracking-tight text-brand-ink"><bdi>{shortDate(s.clock_in)}</bdi></h1>
        <p className="mt-0.5 text-sm text-muted-foreground"><bdi>{store}</bdi> · <bdi>{employee}</bdi></p>
      </div>

      <section className="rounded-[22px] bg-brand-green-deep p-5 text-white">
        <p className="text-[40px] font-extrabold leading-[1.1] tracking-tight tabular-nums">{formatMinutes(Number(s.worked_minutes), lang)}</p>
        <p className="mt-1 text-[13.5px] tabular-nums text-brand-mint">
          <LocalTime iso={s.clock_in} mode="time" /> – {s.clock_out ? <LocalTime iso={s.clock_out} mode="time" /> : t("clock.now")}
          {" · "}{t("clock.earnedThisShift")} {formatMoney(Number(s.amount_cents))}
          {" · "}{t("clock.atRate", { rate: formatMoney(s.hourly_rate_cents_snapshot) })}
        </p>
      </section>

      <section className="grid gap-2">
        <h2 className={sectionTitle}>{t("clock.shiftSection")}</h2>
        <div className="divide-y divide-border rounded-[18px] bg-card px-4 py-1">
          {fact(t("clock.employee"), <bdi>{employee}</bdi>)}
          {fact(t("clock.store"), <bdi>{store}</bdi>)}
          {fact(t("clock.inAt"), <LocalTime iso={s.clock_in} mode="time" />)}
          {fact(t("clock.outAt"), s.clock_out ? <LocalTime iso={s.clock_out} mode="time" /> : t("clock.now"))}
          {fact(t("clock.duration"), formatMinutes(Number(s.worked_minutes), lang))}
          {fact(t("clock.pay"), (
            <>
              {formatMoney(Number(s.amount_cents))}
              {s.hourly_rate_cents_snapshot > 0 && (
                <span className="block text-[12.5px] font-medium text-muted-foreground">
                  {t("common.perHour", { rate: formatMoney(s.hourly_rate_cents_snapshot) })}
                </span>
              )}
            </>
          ))}
        </div>
      </section>

      {sales && (
        <section className="grid gap-2">
          <h2 className={sectionTitle}>{t("clock.cashRegister")}</h2>
          <div className="divide-y divide-border rounded-[18px] bg-card px-4 py-1">
            {fact(t("clock.openingCount"), opening != null ? formatMoney(opening) : t("clock.floatSkipped"))}
            {fact(t("clock.cashSales"), formatMoney(cashSales))}
            {fact(t("clock.expectedInTill"), opening != null ? formatMoney(opening + cashSales) : "—")}
          </div>
        </section>
      )}

      {sales && (
        <section className="grid gap-2">
          <h2 className={sectionTitle}>
            {t("clock.salesDuringShift")} · {t("clock.salesCount", { count: saleRows.length })} · {formatMoney(salesTotal)}
          </h2>
          <div className="divide-y divide-border rounded-[18px] bg-card px-4 py-1">
            {saleRows.length === 0 ? (
              <p className="py-3 text-sm text-muted-foreground">{t("clock.noSalesShift")}</p>
            ) : (
              (showAllSales ? saleRows : saleRows.slice(0, 5)).map((x, i) => (
                <div key={`${x.at}-${i}`} className="flex min-h-12 items-center justify-between gap-3 py-2">
                  <span className="text-[15px] tabular-nums text-muted-foreground">
                    {new Date(x.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", hourCycle: "h23", timeZone: zone })}
                    {" · "}{x.method === "other" && x.other ? <bdi>{x.other}</bdi> : t(`payment.${x.method}` as "payment.cash" | "payment.credit" | "payment.split" | "payment.other")}
                  </span>
                  <span className="text-[15px] font-semibold tabular-nums text-brand-ink">{formatMoney(x.total)}</span>
                </div>
              ))
            )}
            {saleRows.length > 5 && !showAllSales && (
              <button
                type="button" onClick={() => setShowAllSales(true)}
                className="flex min-h-12 w-full items-center justify-between py-2 text-start text-[15px] font-semibold text-brand-green-deep outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                {t("clock.viewAllSales")}
                <ChevronRight className="size-5 text-muted-foreground rtl:rotate-180" strokeWidth={2} aria-hidden />
              </button>
            )}
          </div>
        </section>
      )}

      {onReceipt && (
        <Button variant="outline" size="lg" onClick={onReceipt}>
          <FileText className="size-5" strokeWidth={1.5} aria-hidden /> {t("shiftReceipt.receipt")}
        </Button>
      )}
    </>
  );
}
