import type { Sale } from "@/lib/types";

/**
 * Period totals for the Sales screen, aggregated in SQL by
 * sales_period_summary (migration 40) so the phone receives at most
 * SALES_SHIPPED_CAP sale rows for the list while totals and the chart
 * still cover the whole period (BIN-14). Before the migration runs the
 * summary is computed from the shipped rows, which is exact whenever the
 * period fits under the cap.
 */
export const SALES_SHIPPED_CAP = 2000;

export type SalesBucketRow = { start: string; revenue: number; units: number; count: number };

export type SalesSummary = {
  count: number;
  total_cents: number;
  units: number;
  cash_cents: number;
  credit_cents: number;
  other_cents: number;
  other_by_name: { name: string; cents: number }[];
  voided_count: number;
  voided_total_cents: number;
  buckets: SalesBucketRow[];
};

const cashOf = (s: Sale) => s.cash_cents ?? (s.payment_method === "credit" || s.payment_method === "other" ? 0 : s.total_cents);
const creditOf = (s: Sale) => s.credit_cents ?? (s.payment_method === "credit" ? s.total_cents : 0);
const otherOf = (s: Sale) => s.other_cents ?? (s.payment_method === "other" ? s.total_cents : 0);

/** Same aggregation as the SQL function, from rows already in hand. */
export function summarizeSales(sales: Sale[], bucket: "hour" | "day"): SalesSummary {
  const valid = sales.filter((s) => !s.voided_at);
  const voided = sales.filter((s) => s.voided_at);
  const otherByName = new Map<string, number>();
  for (const s of valid) {
    const cents = otherOf(s);
    if (cents > 0) {
      const name = s.payment_other?.trim() || "—";
      otherByName.set(name, (otherByName.get(name) ?? 0) + cents);
    }
  }
  const buckets = new Map<number, SalesBucketRow>();
  for (const s of valid) {
    const d = new Date(s.created_at);
    if (bucket === "hour") d.setMinutes(0, 0, 0);
    else d.setHours(0, 0, 0, 0);
    const key = d.getTime();
    const b = buckets.get(key) ?? { start: d.toISOString(), revenue: 0, units: 0, count: 0 };
    b.revenue += s.total_cents;
    b.units += s.quantity;
    b.count += 1;
    buckets.set(key, b);
  }
  return {
    count: valid.length,
    total_cents: valid.reduce((n, s) => n + s.total_cents, 0),
    units: valid.reduce((n, s) => n + s.quantity, 0),
    cash_cents: valid.reduce((n, s) => n + cashOf(s), 0),
    credit_cents: valid.reduce((n, s) => n + creditOf(s), 0),
    other_cents: valid.reduce((n, s) => n + otherOf(s), 0),
    other_by_name: [...otherByName.entries()]
      .map(([name, cents]) => ({ name, cents }))
      .sort((a, b) => b.cents - a.cents),
    voided_count: voided.length,
    voided_total_cents: voided.reduce((n, s) => n + s.total_cents, 0),
    buckets: [...buckets.values()].sort((a, b) => a.start.localeCompare(b.start)),
  };
}

/** Hour buckets for short periods, day buckets beyond a week. */
export function summaryBucket(since: Date, until: Date): "hour" | "day" {
  return until.getTime() - since.getTime() <= 8 * 86_400_000 ? "hour" : "day";
}
