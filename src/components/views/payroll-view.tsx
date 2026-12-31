"use client";

import { useState } from "react";
import { FileText } from "lucide-react";
import { Banner } from "@astryxdesign/core/Banner";
import {
  Table as AstryxTable, TableBody, TableCell, TableFooter, TableHeader, TableHeaderCell, TableRow,
} from "@astryxdesign/core/Table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LocalTime } from "@/components/local-time";
import { PayrollEntries } from "@/components/time/time-entry-dialog";
import { ShiftReceiptDialog } from "@/components/time/shift-receipt-dialog";
import { toReceiptShifts, type ShiftReceiptData } from "@/lib/shift-receipt";
import { formatMinutes, formatMoney } from "@/lib/format";
import type { ShiftWithPay } from "@/lib/time";
import { useLang, useT } from "@/i18n/client";

export type PayrollRow = {
  profile_id: string; full_name: string; active: boolean; current_rate_cents: number | null;
  shifts: number; open_shifts: number; worked_minutes: number; amount_cents: number;
};

export function PayrollView({
  from, to, rows, entries, people, stores, asOf, business, timeZone,
}: {
  from: string; to: string; rows: PayrollRow[]; entries: ShiftWithPay[];
  people: { id: string; full_name: string; rate_cents: number | null }[]; stores: { id: string; name: string }[]; asOf: string;
  business: string; timeZone?: string;
}) {
  const t = useT();
  const lang = useLang();
  const [receiptFor, setReceiptFor] = useState<ShiftReceiptData | null>(null);
  const storeName = new Map(stores.map((s) => [s.id, s.name]));
  const nameOf = new Map(rows.map((r) => [r.profile_id, r.full_name]));
  /** Work-hours receipt for one person's finished shifts in this period (or one shift). */
  const receiptOf = (profileId: string, shiftId?: string) => {
    const shifts = toReceiptShifts(
      entries.filter((e) => e.profile_id === profileId && (!shiftId || e.id === shiftId)),
      (id) => storeName.get(id) ?? "",
    );
    return shifts.length ? { business, employee: nameOf.get(profileId) ?? "", shifts, timeZone } : null;
  };
  const visible = rows.filter((r) => r.shifts > 0 || r.active);
  const totalCents = visible.reduce((n, r) => n + Number(r.amount_cents), 0);
  const totalMinutes = visible.reduce((n, r) => n + Number(r.worked_minutes), 0);
  const openCount = visible.reduce((n, r) => n + Number(r.open_shifts), 0);

  const rateOf = (r: PayrollRow) =>
    r.current_rate_cents != null ? t("common.perHour", { rate: formatMoney(r.current_rate_cents) }) : "—";
  const shiftsLine = (r: PayrollRow) => (
    <>
      {t("payroll.shifts", { count: r.shifts })}
      {r.open_shifts > 0 && <span className="ms-1 font-medium text-brand-olive">· {t("payroll.openCount", { count: r.open_shifts })}</span>}
    </>
  );
  const receiptButton = (r: PayrollRow) =>
    r.shifts > r.open_shifts ? (
      <Button variant="ghost" size="sm" className="-ms-2" onClick={() => setReceiptFor(receiptOf(r.profile_id))}>
        <FileText className="size-5" strokeWidth={1.5} aria-hidden /> {t("shiftReceipt.receipt")}
      </Button>
    ) : null;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold">{t("nav.payroll")}</h1>
        <span className="text-sm text-muted-foreground">{t("payroll.asOf")} <LocalTime iso={asOf} mode="time" /> · {t("payroll.refreshNote")}</span>
      </div>
      <form className="flex flex-wrap items-end gap-2" action="/payroll">
        <div className="grid gap-1">
          <Label htmlFor="payroll-from">{t("payroll.from")}</Label>
          <Input id="payroll-from" type="date" name="from" defaultValue={from} />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="payroll-to">{t("payroll.to")}</Label>
          <Input id="payroll-to" type="date" name="to" defaultValue={to} />
        </div>
        <Button type="submit" size="lg">{t("payroll.show")}</Button>
      </form>

      {openCount > 0 && (
        <Banner status="warning" container="card" elevation="none" title={t("payroll.openWarning", { count: openCount })} />
      )}

      <section className="rounded-lg border border-border bg-card px-4 py-2">
        {/* Phones: ruled list rows with the amount at the end edge. */}
        <ul className="divide-y divide-border sm:hidden">
          {visible.map((r) => (
            <li key={r.profile_id} className="grid gap-1 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <div className="min-w-0 font-medium break-words"><bdi>{r.full_name}</bdi></div>
                <div className="shrink-0 font-semibold tabular-nums">{formatMoney(Number(r.amount_cents))}</div>
              </div>
              <div className="text-sm text-muted-foreground">{shiftsLine(r)}</div>
              <div className="grid grid-cols-2 gap-2 text-sm">
                <div>
                  <span className="text-muted-foreground">{t("payroll.hours")}: </span>
                  <span className="tabular-nums">{formatMinutes(Number(r.worked_minutes), lang)}</span>
                </div>
                <div className="text-end">
                  <span className="text-muted-foreground">{t("payroll.currentRate")}: </span>
                  <span className="tabular-nums">{rateOf(r)}</span>
                </div>
              </div>
              {receiptButton(r)}
            </li>
          ))}
          <li className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-border py-3 font-semibold">
            <span>{t("common.total")}</span>
            <span className="tabular-nums">{formatMinutes(totalMinutes, lang)} · {formatMoney(totalCents)}</span>
          </li>
        </ul>

        {/* Wider screens: Astryx table, children mode. */}
        <div className="hidden sm:block">
          <AstryxTable density="balanced" dividers="rows">
            <TableHeader>
              <TableRow isHeaderRow>
                <TableHeaderCell scope="col">{t("common.employee")}</TableHeaderCell>
                <TableHeaderCell scope="col"><span className="block text-end">{t("payroll.hours")}</span></TableHeaderCell>
                <TableHeaderCell scope="col"><span className="block text-end">{t("payroll.currentRate")}</span></TableHeaderCell>
                <TableHeaderCell scope="col"><span className="block text-end">{t("payroll.owed")}</span></TableHeaderCell>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((r) => (
                <TableRow key={r.profile_id}>
                  <TableCell>
                    <div className="font-medium break-words"><bdi>{r.full_name}</bdi></div>
                    <div className="text-sm text-muted-foreground">{shiftsLine(r)}</div>
                    {receiptButton(r)}
                  </TableCell>
                  <TableCell><span className="block text-end tabular-nums">{formatMinutes(Number(r.worked_minutes), lang)}</span></TableCell>
                  <TableCell><span className="block text-end tabular-nums">{rateOf(r)}</span></TableCell>
                  <TableCell><span className="block text-end font-semibold tabular-nums">{formatMoney(Number(r.amount_cents))}</span></TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell><span className="font-semibold">{t("common.total")}</span></TableCell>
                <TableCell><span className="block text-end font-semibold tabular-nums">{formatMinutes(totalMinutes, lang)}</span></TableCell>
                <TableCell>{""}</TableCell>
                <TableCell><span className="block text-end font-semibold tabular-nums">{formatMoney(totalCents)}</span></TableCell>
              </TableRow>
            </TableFooter>
          </AstryxTable>
        </div>

        <p className="border-t border-border pt-2 pb-1 text-sm text-muted-foreground">
          {t("payroll.snapshotNote")}
        </p>
      </section>

      <PayrollEntries entries={entries} people={people} stores={stores}
        onReceipt={(e) => setReceiptFor(receiptOf(e.profile_id, e.id))} />
      <ShiftReceiptDialog data={receiptFor} onClose={() => setReceiptFor(null)} />
    </div>
  );
}
