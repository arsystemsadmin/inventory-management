"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ShiftReceiptDialog } from "@/components/time/shift-receipt-dialog";
import { LocalTime } from "@/components/local-time";
import { ClockControls } from "@/components/time/clock-controls";
import { formatMinutes, formatMoney } from "@/lib/format";
import type { ShiftWithPay } from "@/lib/time";
import { nextYm } from "@/lib/dates";
import { toReceiptShifts, type ShiftReceiptData } from "@/lib/shift-receipt";
import { useLocale, useT } from "@/i18n/client";

export type ReceiptParty = { business: string; employee: string; email?: string | null; timeZone?: string };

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
  const list = [...shifts].sort((a, b) => b.clock_in.localeCompare(a.clock_in));
  const open = openShift ?? list.find((s) => s.is_open);
  const storeName = new Map((storeNames ?? stores).map((s) => [s.id, s.name]));
  const [receiptFor, setReceiptFor] = useState<ShiftReceiptData | null>(null);
  const closed = toReceiptShifts(list, (id) => storeName.get(id) ?? "");
  const openReceipt = (ids?: string[]) => {
    const picked = ids ? closed.filter((s) => ids.includes(s.id)) : closed;
    if (picked.length) setReceiptFor({ ...receipt, shifts: picked });
  };
  const monthLabel = (ym: string) =>
    new Date(`${ym}-01T00:00:00Z`).toLocaleDateString(locale, { month: "long", year: "numeric", timeZone: "UTC" });
  const weekMinutes = list.reduce((n, s) => n + Number(s.worked_minutes), 0);
  const weekCents = list.reduce((n, s) => n + Number(s.amount_cents), 0);

  const stat = (label: string, value: string) => (
    <div className="min-w-0 px-2 py-3">
      <div className="text-xs break-words text-muted-foreground">{label}</div>
      <div className="font-semibold break-words tabular-nums">{value}</div>
    </div>
  );

  return (
    <div className="mx-auto grid w-full max-w-md gap-4">
      <h1 className="text-2xl font-semibold">{t("nav.clock")}</h1>
      <section className="grid gap-4 rounded-lg border border-border bg-card px-4 py-4">
        <h2 className="text-lg font-semibold break-words">
          {open ? t("clock.onShiftAt", { store: storeName.get(open.store_id) ?? "" }) : t("clock.clockedOut")}
        </h2>
        {open && (
          <div className="grid gap-1 text-center">
            <div className="text-sm text-muted-foreground">{t("clock.earnedThisShift")}</div>
            <div className="text-4xl font-semibold tabular-nums">{formatMoney(Number(open.amount_cents))}</div>
            <div className="text-sm tabular-nums">
              {formatMinutes(Number(open.worked_minutes))} · {t("clock.since")} <LocalTime iso={open.clock_in} mode="time" />
            </div>
            <div className="text-sm text-muted-foreground tabular-nums">{t("clock.atRate", { rate: formatMoney(open.hourly_rate_cents_snapshot) })}</div>
          </div>
        )}
        <ClockControls isOpen={!!open} stores={stores} />
        <p className="text-center text-sm text-muted-foreground">
          {t("clock.updated")} <LocalTime iso={asOf} mode="time" /> · {t("clock.refreshNote")}
        </p>
      </section>

      <div className="grid grid-cols-3 divide-x divide-border rounded-lg border border-border bg-card text-center">
        {stat(t("clock.myRate"), rateCents != null ? t("common.perHour", { rate: formatMoney(rateCents) }) : "—")}
        {stat(month ? t("clock.hoursIn") : t("clock.hoursThisWeek"), formatMinutes(weekMinutes))}
        {stat(month ? t("clock.earnedIn") : t("clock.earnedThisWeek"), formatMoney(weekCents))}
      </div>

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
            <ul className="divide-y divide-border rounded-lg border border-border bg-card text-sm">
              {list.map((s) => {
                const body = (
                  <>
                    <div className="min-w-0">
                      <div className="font-medium break-words"><LocalTime iso={s.clock_in} mode="date" /> · <bdi>{storeName.get(s.store_id) ?? ""}</bdi></div>
                      <div className="text-sm text-muted-foreground tabular-nums">
                        <LocalTime iso={s.clock_in} mode="time" /> – {s.clock_out ? <LocalTime iso={s.clock_out} mode="time" /> : <span className="font-medium text-primary">{t("clock.now")}</span>}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <div className="text-end">
                        <div className="font-semibold tabular-nums">{formatMoney(Number(s.amount_cents))}</div>
                        <div className="text-sm text-muted-foreground tabular-nums">{formatMinutes(Number(s.worked_minutes))}</div>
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
                        className="flex min-h-11 w-full items-center justify-between gap-2 px-4 py-2.5 text-start outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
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
      <ShiftReceiptDialog data={receiptFor} onClose={() => setReceiptFor(null)} />
    </div>
  );
}
