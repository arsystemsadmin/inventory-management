"use client";

import Link from "next/link";
import { ChevronRight, ShoppingBag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LocalTime } from "@/components/local-time";
import { StockBadge } from "@/components/stock-badge";
import { PaymentBadge } from "@/components/sales/payment-badge";
import { StoreStatusBadge } from "@/components/stores/store-badges";
import { openSell } from "@/lib/cart";
import { formatMinutes, formatMoney, STOCK_ORDER } from "@/lib/format";
import type { ShiftWithPay } from "@/lib/time";
import type { Item, Sale, Store } from "@/lib/types";
import { useT } from "@/i18n/client";
import { useNames } from "@/lib/use-names";
import { cn } from "@/lib/utils";

export type DashboardSummary = {
  store_id: string; store_name: string; store_status: Store["status"]; today_cents: number; today_units: number;
  week_cents: number; week_units: number;
};

const sectionClass = "rounded-lg border border-border bg-card";
const sectionTitleClass = "px-4 pt-4 pb-2 text-base font-semibold";
const ruledListClass = "divide-y divide-border px-4 pb-2";
const rowClass = "flex min-h-12 items-center justify-between gap-3 py-3";

export function DashboardView({
  summary, alerts, openShifts, weekPayrollCents, pendingApprovals, recent, peopleNames, asOf,
}: {
  summary: DashboardSummary[]; alerts: Item[]; openShifts: ShiftWithPay[]; weekPayrollCents: number;
  pendingApprovals: number; recent: Sale[]; peopleNames: Record<string, string>; asOf: string;
}) {
  const names = useNames();
  const t = useT();
  const sortedAlerts = [...alerts].sort((a, b) => STOCK_ORDER[a.stock_status] - STOCK_ORDER[b.stock_status] || a.quantity - b.quantity);
  const storeName = new Map(summary.map((s) => [s.store_id, s.store_name]));
  const todayCents = summary.reduce((n, s) => n + Number(s.today_cents), 0);
  const todayUnits = summary.reduce((n, s) => n + Number(s.today_units), 0);
  const weekCents = summary.reduce((n, s) => n + Number(s.week_cents), 0);
  const laborNow = openShifts.reduce((n, s) => n + Number(s.amount_cents), 0);

  const tile = (label: string, value: string, sub: React.ReactNode, href?: string) => {
    const body = (
      <div className={cn(sectionClass, "flex h-full flex-col gap-1 p-4")}>
        <div className="text-sm text-muted-foreground">{label}</div>
        <div className="text-[28px] leading-tight font-medium tabular-nums">{value}</div>
        <div className="mt-auto text-xs break-words text-muted-foreground">{sub}</div>
      </div>
    );
    return href ? (
      <Link href={href} className="block h-full min-w-0 rounded-lg transition-colors hover:bg-muted/40">
        {body}
      </Link>
    ) : body;
  };

  const attentionRow = (label: string, sub: React.ReactNode, count: number, href: string) => (
    <li>
      <Link href={href} className="flex min-h-14 items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50 active:bg-muted">
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{label}</span>
          <span className="block text-xs text-muted-foreground">{sub}</span>
        </span>
        <span className="text-2xl font-medium tabular-nums">{count}</span>
        <ChevronRight className="size-5 shrink-0 text-muted-foreground rtl:rotate-180" strokeWidth={1.5} aria-hidden />
      </Link>
    </li>
  );

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t("nav.dashboard")}</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            <span className="me-1.5 inline-block size-2 animate-pulse rounded-full bg-primary align-middle" aria-hidden />
            {t("dashboard.live")} <LocalTime iso={asOf} mode="time" />{t("dashboard.refreshNote")}
          </p>
        </div>
        <Button size="lg" onClick={() => openSell()}>
          <ShoppingBag /> {t("quickSell.button")}
        </Button>
      </div>

      {/* Sales band: today's figure leads, the week sits beside it. */}
      <section className="grid gap-4 rounded-lg bg-brand-deep p-4 text-white sm:grid-cols-2 sm:p-5">
        <Link href="/sales?range=today" className="block min-w-0 rounded-md">
          <div className="text-sm text-brand-mint">{t("dashboard.salesToday")}</div>
          <div className="mt-1 text-4xl leading-tight font-semibold tabular-nums">{formatMoney(todayCents)}</div>
          <div className="mt-2 h-1 w-10 rounded-sm bg-brand-yellow" aria-hidden />
          <div className="mt-2 text-sm text-brand-mint">{t("dashboard.itemsSold", { count: todayUnits })}</div>
        </Link>
        <Link href="/sales?range=7d" className="block min-w-0 rounded-md border-t border-white/15 pt-4 sm:border-t-0 sm:border-s sm:ps-5 sm:pt-0">
          <div className="text-sm text-brand-mint">{t("stores.thisWeek")}</div>
          <div className="mt-1 text-[28px] leading-tight font-medium tabular-nums">{formatMoney(weekCents)}</div>
          <div className="mt-2 text-sm text-brand-mint">{t("dashboard.allStores")}</div>
        </Link>
      </section>

      <div className="grid grid-cols-2 gap-3">
        {tile(t("dashboard.onShiftNow"), String(openShifts.length), openShifts.length ? t("dashboard.accrued", { amount: formatMoney(laborNow) }) : t("dashboard.nobodyClockedIn"))}
        {tile(t("dashboard.wagesThisWeek"), formatMoney(weekPayrollCents), t("dashboard.owedSoFar"), "/payroll")}
      </div>

      <section className={sectionClass}>
        <h2 className={sectionTitleClass}>{t("dashboard.salesByStore")}</h2>
        <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-4 px-4 py-2 text-xs text-muted-foreground">
          <span>{t("dashboard.store")}</span>
          <span className="min-w-20 text-end sm:min-w-28">{t("stores.today")}</span>
          <span className="min-w-20 text-end sm:min-w-28">{t("stores.thisWeek")}</span>
        </div>
        <ul className="divide-y divide-border border-t border-border px-4">
          {summary.map((s) => (
            <li key={s.store_id} className="grid min-h-12 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 py-3">
              <span className="flex min-w-0 flex-wrap items-center gap-2">
                <Link href={`/stores/${s.store_id}`} className="min-w-0 font-medium break-words hover:underline">
                  <bdi>{s.store_name}</bdi>
                </Link>
                <StoreStatusBadge status={s.store_status} />
              </span>
              <span className="min-w-20 text-end sm:min-w-28">
                <span className="block font-medium tabular-nums">{formatMoney(s.today_cents)}</span>
                <span className="block text-xs text-muted-foreground">{t("dashboard.units", { count: s.today_units })}</span>
              </span>
              <span className="min-w-20 text-end sm:min-w-28">
                <span className="block font-medium tabular-nums">{formatMoney(s.week_cents)}</span>
                <span className="block text-xs text-muted-foreground">{t("dashboard.units", { count: s.week_units })}</span>
              </span>
            </li>
          ))}
        </ul>
        <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 border-t border-border px-4 py-3 font-semibold">
          <span>{t("common.total")}</span>
          <span className="min-w-20 text-end tabular-nums sm:min-w-28">{formatMoney(todayCents)}</span>
          <span className="min-w-20 text-end tabular-nums sm:min-w-28">{formatMoney(weekCents)}</span>
        </div>
      </section>

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <section className={sectionClass}>
          <h2 className={sectionTitleClass}>{t("stores.latestSales")}</h2>
          {recent.length === 0 ? <p className="px-4 pb-4 text-sm text-muted-foreground">{t("stores.noSales")}</p> : (
            <ul className={ruledListClass}>
              {recent.map((s) => (
                <li key={s.id} className={rowClass}>
                  <div className="min-w-0">
                    <div className="break-words font-medium">{s.quantity} × <bdi>{s.item_name}</bdi>{names.variant(s.size, s.color) && <span className="text-muted-foreground"> · <bdi>{names.variant(s.size, s.color)}</bdi></span>}</div>
                    <div className="text-xs text-muted-foreground"><bdi>{storeName.get(s.store_id)}</bdi> · <bdi>{peopleNames[s.sold_by]}</bdi> · <LocalTime iso={s.created_at} mode="time" /></div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="font-semibold tabular-nums">{formatMoney(s.total_cents)}</span>
                    <PaymentBadge method={s.payment_method} cashCents={s.cash_cents} creditCents={s.credit_cents} otherName={s.payment_other} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={sectionClass}>
          <h2 className={sectionTitleClass}>{t("dashboard.whosClockedIn")}</h2>
          {openShifts.length === 0 ? <p className="px-4 pb-4 text-sm text-muted-foreground">{t("dashboard.nobodyOnShift")}</p> : (
            <ul className={ruledListClass}>
              {openShifts.map((s) => (
                <li key={s.id} className={rowClass}>
                  <div className="min-w-0">
                    <div className="font-medium"><bdi>{peopleNames[s.profile_id]}</bdi></div>
                    <div className="text-xs text-muted-foreground">
                      <bdi>{storeName.get(s.store_id)}</bdi> · {t("clock.since")} <LocalTime iso={s.clock_in} />
                      {Number(s.worked_minutes) > 12 * 60 && <span className="ms-1 font-medium text-red-700">· {t("dashboard.forgotClockOut")}</span>}
                    </div>
                  </div>
                  <div className="shrink-0 text-end">
                    <div className="font-semibold tabular-nums">{formatMoney(Number(s.amount_cents))}</div>
                    <div className="text-xs text-muted-foreground">{formatMinutes(Number(s.worked_minutes))} · {t("common.perHour", { rate: formatMoney(s.hourly_rate_cents_snapshot) })}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className={sectionClass}>
        <ul className="divide-y divide-border">
          {attentionRow(
            t("dashboard.stockAlerts"),
            t("dashboard.outOfStockCount", { count: alerts.filter((a) => a.stock_status === "OUT").length }),
            alerts.length,
            "/inventory?status=ALERTS",
          )}
          {attentionRow(t("nav.approvals"), t("dashboard.waitingForYou"), pendingApprovals, "/approvals")}
        </ul>
      </section>

      <section className={sectionClass}>
        <h2 className={sectionTitleClass}>{t("dashboard.stockAlerts")}</h2>
        {sortedAlerts.length === 0 ? <p className="px-4 pb-4 text-sm text-muted-foreground">{t("dashboard.wellStocked")}</p> : (
          <ul className={cn(ruledListClass, "max-h-96 overflow-y-auto")}>
            {sortedAlerts.map((i) => (
              <li key={i.id} className={rowClass}>
                <Link href={`/stores/${i.store_id}`} className="min-w-0">
                  <div className="break-words font-medium"><bdi>{i.name}</bdi>{names.variant(i.size, i.color) && <span className="text-muted-foreground"> · <bdi>{names.variant(i.size, i.color)}</bdi></span>}</div>
                  <div className="text-xs text-muted-foreground"><bdi>{storeName.get(i.store_id)}</bdi> · {t("dashboard.alertAt", { count: i.low_stock_threshold })}</div>
                </Link>
                <div className="flex shrink-0 items-center gap-2"><span className="font-semibold tabular-nums">{i.quantity}</span><StockBadge status={i.stock_status} /></div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
