"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { clientLang, useT } from "@/i18n/client";
import type { SalesRange } from "@/lib/sales-range";

export type DateChoice = { range: SalesRange } | { from: string; to: string };

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parse = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

/** Dates sheet: presets (Today, Yesterday, 7/30/90 days, 12 months) + tap two days for a custom range. */
export function DateRangeSheet({
  open, onClose, range, from, to, onApply,
}: {
  open: boolean;
  onClose: () => void;
  range: SalesRange;
  from?: string;
  to?: string;
  onApply: (choice: DateChoice) => void;
}) {
  const t = useT();
  const lang = clientLang();
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const [start, setStart] = useState<string | null>(from ?? null);
  const [end, setEnd] = useState<string | null>(to ?? null);
  const [month, setMonth] = useState(() => { const d = from ? parse(from) : today; return new Date(d.getFullYear(), d.getMonth(), 1); });

  useEffect(() => {
    if (!open) return;
    setStart(from ?? null);
    setEnd(to ?? null);
    const d = from ? parse(from) : today;
    setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const pick = (day: string) => {
    if (!start || (start && end)) { setStart(day); setEnd(null); return; }
    if (day < start) { setEnd(start); setStart(day); } else setEnd(day);
  };
  const preset = (choice: DateChoice) => { onApply(choice); onClose(); };
  const yesterday = ymd(addDays(today, -1));
  const isYesterday = from === yesterday && to === yesterday;
  const presets: { label: string; active: boolean; choice: DateChoice }[] = [
    { label: t("sales.range_today"), active: !from && range === "today", choice: { range: "today" } },
    { label: t("sales.yesterday"), active: isYesterday, choice: { from: yesterday, to: yesterday } },
    { label: t("sales.range_7d"), active: !from && range === "7d", choice: { range: "7d" } },
    { label: t("sales.range_30d"), active: !from && range === "30d", choice: { range: "30d" } },
    { label: t("sales.range_90d"), active: !from && range === "90d", choice: { range: "90d" } },
    { label: t("sales.range_12m"), active: !from && range === "12m", choice: { range: "12m" } },
  ];

  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (Date | null)[] = [
    ...Array.from({ length: first.getDay() }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1)),
  ];
  const fmt = (s: string | null) => s
    ? parse(s).toLocaleDateString(lang === "he" ? "he-IL" : "en-GB", { day: "numeric", month: "short", year: "numeric" })
    : "—";
  const monthLabel = month.toLocaleDateString(lang === "he" ? "he-IL" : "en-GB", { month: "long", year: "numeric" });
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Date(2026, 11, 20 + i).toLocaleDateString(lang === "he" ? "he-IL" : "en-GB", { weekday: "narrow" }));

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("sales.dates")}</DialogTitle>
          <DialogDescription className="sr-only">{t("sales.datesNote")}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap gap-2" role="group" aria-label={t("salesChart.period")}>
          {presets.map((p) => (
            <button key={p.label} type="button" aria-pressed={p.active} onClick={() => preset(p.choice)}
              className={cn("press min-h-11 rounded-full px-4 text-sm font-semibold",
                p.active ? "bg-primary text-white" : "bg-brand-sand/70 text-brand-ink")}>
              {p.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-2 text-center">
          <div className={cn("rounded-xl px-3 py-2", start && !end ? "bg-brand-yellow" : "bg-brand-sand/60")}>
            <div className="text-xs font-semibold uppercase tracking-wide text-brand-section">{t("sales.from")}</div>
            <div className="font-semibold tabular-nums">{fmt(start)}</div>
          </div>
          <div className={cn("rounded-xl px-3 py-2", start && end ? "bg-brand-yellow" : "bg-brand-sand/60")}>
            <div className="text-xs font-semibold uppercase tracking-wide text-brand-section">{t("sales.to")}</div>
            <div className="font-semibold tabular-nums">{fmt(end)}</div>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between pb-1">
            <button type="button" aria-label={t("sales.prevMonth")}
              onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
              className="press grid size-11 place-items-center rounded-full hover:bg-muted">
              <ChevronLeft className="size-5 rtl:rotate-180" strokeWidth={1.5} />
            </button>
            <span className="font-semibold"><bdi>{monthLabel}</bdi></span>
            <button type="button" aria-label={t("sales.nextMonth")}
              disabled={month >= new Date(today.getFullYear(), today.getMonth(), 1)}
              onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
              className="press grid size-11 place-items-center rounded-full hover:bg-muted disabled:opacity-30">
              <ChevronRight className="size-5 rtl:rotate-180" strokeWidth={1.5} />
            </button>
          </div>
          <div className="grid grid-cols-7 text-center text-xs font-semibold text-brand-meta" aria-hidden>
            {weekdays.map((w, i) => <span key={i} className="py-1">{w}</span>)}
          </div>
          <div className="grid grid-cols-7">
            {cells.map((d, i) => {
              if (!d) return <span key={i} />;
              const day = ymd(d);
              const future = d > today;
              const isStart = day === start;
              const isEnd = day === end;
              const inRange = !!start && !!end && day > start && day < end;
              const isToday = day === ymd(today);
              return (
                <button key={i} type="button" disabled={future} onClick={() => pick(day)}
                  aria-pressed={isStart || isEnd} aria-label={fmt(day)}
                  className={cn(
                    "press grid min-h-11 place-items-center text-[0.9375rem] tabular-nums",
                    inRange && "bg-brand-yellow/50",
                    (isStart || isEnd) && "rounded-full bg-primary font-bold text-white",
                    isToday && !isStart && !isEnd && "font-bold text-primary underline underline-offset-4",
                    future && "text-brand-meta/40",
                  )}>
                  {d.getDate()}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex gap-2">
          <Button variant="outline" className="min-h-12 flex-1" onClick={() => preset({ range: "today" })}>
            {t("sales.clearFilters")}
          </Button>
          <Button variant="success" className="min-h-12 flex-[2]" disabled={!start}
            onClick={() => { if (start) preset({ from: start, to: end ?? start }); }}>
            {t("sales.showSales")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
