export interface DaySummary {
  day: string;
  store_id: string;
  sales_count: number;
  units: number;
  total_cents: number;
  cash_cents: number;
  credit_cents: number;
  other_cents: number;
  voided_count: number;
  terminal_cents: number;
  /** Refunds made that day (migration 25). */
  refund_cents?: number;
  refund_cash_cents?: number;
  people: { profile_id: string; name: string | null; total_cents: number; count: number }[];
  /** First opening float counted at clock-in that day (migration 36); null = none/skipped. */
  opening_float_cents?: number | null;
}

export interface StoreClosing {
  id: string;
  store_id: string;
  day: string;
  sales_count: number;
  units: number;
  total_cents: number;
  cash_cents: number;
  credit_cents: number;
  other_cents: number;
  voided_count: number;
  terminal_cents: number;
  /** Refunds made that day (migration 25). */
  refund_cents?: number;
  refund_cash_cents?: number;
  opening_cash_cents: number;
  counted_cash_cents: number;
  difference_cents: number;
  notes: string | null;
  closed_by: string | null;
  updated_at: string;
}

/** "YYYY-MM-DD" for now in a time zone. */
export function todayIn(timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export function addDays(day: string, n: number) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
