"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Banknote, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Clock3, FileText, Loader2 } from "lucide-react";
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
import { useLocale, useT } from "@/i18n/client";

export type ReceiptParty = { business: string; employee: string; email?: string | null; timeZone?: string };

const elapsed = (minutes: number) =>
  `${Math.floor(minutes / 60)}:${String(Math.round(minutes % 60)).padStart(2, "0")}`;

/**
 * Clock screen (Rob's picked design): deep-green clock card, then an iOS
 * menu — hours, shift history, and the cash register row, which holds the
 * optional opening count for the open shift. No prompt after clock-in.
 */
export function ClockView({
  shifts, openShift, rateCents, stores, storeNames, asOf, month, currentMonth, receipt,
}: {
  shifts: ShiftWithPay[]; openShift?: ShiftWithPay | null; rateCents: number | null;
  /** Stores open for clocking in. */
  stores: { id: string; name: string }[];
  /** Every store, including closed ones, to name past shifts. */
  storeNames?: { id: string; name: string }[];
  asOf: string;
  /** "YYYY-MM" when showing a past month instead of this week. */
  month?: string | null; currentMonth: string; receipt: ReceiptParty;
}) {
  const t = useT();
  const locale = useLocale();
  const actions = useActions();
  const list = [...shifts].sort((a, b) => b.clock_in.localeCompare(a.clock_in));
  const open = openShift ?? list.find((s) => s.is_open);
  const storeName = new Map((storeNames ?? stores).map((s) => [s.id, s.name]));
  const [receiptFor, setReceiptFor] = useState<ShiftReceiptData | null>(null);
  const [historyOpen, setHistoryOpen] = useState(!!month);
  const [cashOpen, setCashOpen] = useState(false);
  const [cashValue, setCashValue] = useState("");
  const [cashPending, startCash] = useTransition();
  const closed = toReceiptShifts(list, (id) => storeName.get(id) ?? "");
  const openReceipt = (ids?: string[]) => {
    const picked = ids ? closed.filter((s) => ids.includes(s.id)) : closed;
    if (picked.length) setReceiptFor({ ...receipt, shifts: picked });
  };
  const monthLabel = (ym: string) =>
    new Date(`${ym}-01T00:00:00Z`).toLocaleDateString(locale, { month: "long", year: "numeric", timeZone: "UTC" });
  const weekMinutes = list.reduce((n, s) => n + Number(s.worked_minutes), 0);
  const weekCents = list.reduce((n, s) => n + Number(s.amount_cents), 0);
  const floatCents = open?.opening_float_cents ?? null;
  const zone = receipt.timeZone || undefined;
  const dateLine = new Date(asOf).toLocaleDateString(locale, {
    weekday: "long", day: "numeric", month: "long", timeZone: zone,
  });
  const timeNow = new Date(asOf).toLocaleTimeString(locale, {
    hour: "numeric", minute: "2-digit", hourCycle: "h23", timeZone: zone,
  });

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
      if (res.ok) { toast.success(res.message); setCashOpen(false); }
      else toast.error(res.error);
    });
  };

  const menuRow = "flex min-h-14 w-full items-center gap-3 px-4 py-3 text-start";
  const menuIcon = "grid size-[34px] shrink-0 place-items-center rounded-[10px]";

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
              {" · "}{t("clock.atRate", { rate: formatMoney(open.hourly_rate_cents_snapshot) })}
            </p>
          </>
        ) : (
          <>
            <p className="text-[13px] font-semibold text-brand-mint">{t("clock.notClockedIn")}</p>
            <p className="text-[44px] font-extrabold leading-[1.1] tracking-tight text-white tabular-nums" suppressHydrationWarning>{timeNow}</p>
            <p className="mb-4 mt-0.5 text-[13.5px] text-brand-mint">{t("clock.countedFromTap")}</p>
          </>
        )}
        <ClockControls isOpen={!!open} stores={stores} />
      </section>

      {/* Menu */}
      <section className="overflow-hidden rounded-[18px] bg-card">
        <div className={cn(menuRow, "border-b border-muted")}>
          <span className={cn(menuIcon, "bg-brand-mint text-brand-green-deep")}>
            <Clock3 className="size-[17px]" strokeWidth={2} aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15.5px] font-semibold text-brand-ink">
              {month ? t("clock.hoursIn") : t("clock.hoursThisWeek")}
            </span>
            <span className="block truncate text-[12.5px] tabular-nums text-muted-foreground">
              {formatMoney(weekCents)} {month ? t("clock.earnedIn") : t("clock.earnedThisWeek")}
              {rateCents != null && <> · {t("common.perHour", { rate: formatMoney(rateCents) })}</>}
            </span>
          </span>
          <span className="shrink-0 text-sm font-semibold tabular-nums text-muted-foreground">{formatMinutes(weekMinutes)}</span>
        </div>

        <button
          type="button" aria-expanded={historyOpen} onClick={() => setHistoryOpen((v) => !v)}
          className={cn(menuRow, "border-b border-muted outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring")}
        >
          <span className={cn(menuIcon, "bg-brand-mint text-brand-green-deep")}>
            <CalendarDays className="size-[17px]" strokeWidth={2} aria-hidden />
          </span>
          <span className="min-w-0 flex-1 truncate text-[15.5px] font-semibold text-brand-ink">{t("clock.shiftHistory")}</span>
          <ChevronDown
            className={cn("size-5 shrink-0 text-muted-foreground transition-transform", historyOpen && "rotate-180")}
            strokeWidth={2} aria-hidden
          />
        </button>

        <div>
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
            <span className="shrink-0 text-sm font-semibold tabular-nums text-muted-foreground">
              {!open ? "—" : floatCents != null ? formatMoney(floatCents) : t("clock.floatNotSet")}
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
            </div>
          )}
        </div>
      </section>

      <p className="text-center text-xs text-muted-foreground">
        {t("clock.updated")} <LocalTime iso={asOf} mode="time" /> · {t("clock.refreshNote")}
      </p>

      {historyOpen && (
        <section className="grid gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold">{month ? t("clock.shiftsIn", { month: monthLabel(month) }) : t("clock.thisWeeksShifts")}</h2>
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
          {list.length === 0 ? <p className="text-sm text-muted-foreground">{month ? t("clock.noShiftsMonth") : t("clock.noShifts")}</p> : (
            <>
              {closed.length > 0 && <p className="text-sm text-muted-foreground">{t("clock.tapForReceipt")}</p>}
              <ul className="divide-y divide-border overflow-hidden rounded-[18px] bg-card text-sm">
                {list.map((s) => {
                  const body = (
                    <>
                      <div className="min-w-0">
                        <div className="font-medium break-words"><LocalTime iso={s.clock_in} mode="date" /> · <bdi>{storeName.get(s.store_id) ?? ""}</bdi></div>
                        <div className="text-sm tabular-nums text-muted-foreground">
                          <LocalTime iso={s.clock_in} mode="time" /> – {s.clock_out ? <LocalTime iso={s.clock_out} mode="time" /> : <span className="font-medium text-primary">{t("clock.now")}</span>}
                          {s.opening_float_cents != null && <> · {t("clock.floatShown", { amount: formatMoney(s.opening_float_cents) })}</>}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        <div className="text-end">
                          <div className="font-semibold tabular-nums">{formatMoney(Number(s.amount_cents))}</div>
                          <div className="text-sm tabular-nums text-muted-foreground">{formatMinutes(Number(s.worked_minutes))}</div>
                        </div>
                        {!s.is_open && <FileText className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden />}
                      </div>
                    </>
                  );
                  return (
                    <li key={s.id}>
                      {s.is_open ? (
                        <div className="flex min-h-11 items-center justify-between gap-2 px-4 py-2.5">{body}</div>
                      ) : (
                        <button type="button" onClick={() => openReceipt([s.id])}
                          aria-label={`${t("shiftReceipt.receipt")}: ${new Date(s.clock_in).toLocaleDateString(locale)}`}
                          className="flex min-h-11 w-full items-center justify-between gap-2 px-4 py-2.5 text-start outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                          {body}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
              {closed.length > 1 && (
                <Button variant="outline" size="lg" onClick={() => openReceipt()}>
                  <FileText className="size-5" strokeWidth={1.5} aria-hidden /> {t("shiftReceipt.allShifts", { count: closed.length })}
                </Button>
              )}
            </>
          )}
        </section>
      )}
      <ShiftReceiptDialog data={receiptFor} onClose={() => setReceiptFor(null)} />
    </div>
  );
}
