/** Shared types and math for changing (exchanging) and refunding a finished sale. */

export type MoneyMethod = "cash" | "credit" | "other";

export interface SaleLine {
  id: string; item_id: string; item_name: string; size: string | null; color: string | null;
  quantity: number; refunded_qty: number; unit_price_cents: number; total_cents: number;
  cash_cents: number; credit_cents: number; other_cents: number; payment_other: string | null;
}
export interface StoreItemOption {
  id: string; name: string; alt_name?: string | null; size: string | null; color: string | null; price_cents: number; quantity: number; sku: string | null;
}
export interface SaleChangeData { saleRef: string; storeId: string; lines: SaleLine[]; items: StoreItemOption[] }

export interface ExchangeResult {
  sale_ref: string; old_total_cents: number; new_total_cents: number; difference_cents: number;
  cash_cents: number; credit_cents: number; other_cents: number;
}
export interface RefundResult { sale_ref: string; amount_cents: number; units: number; method: MoneyMethod }

export interface SaleRefund {
  id: string; store_id: string; sale_id: string; sale_ref: string; item_id: string; item_name: string;
  size: string | null; color: string | null; quantity: number; amount_cents: number; method: MoneyMethod;
  payment_other: string | null; reason: string | null; refunded_by: string | null; created_at: string;
}

/**
 * How a lower total is given back (same rule as the database): the chosen
 * method first, up to what was paid that way, then cash, card, other.
 */
export function refundSplit(paid: { cash: number; credit: number; other: number }, amount: number, method: MoneyMethod) {
  const out = { cash: 0, credit: 0, other: 0 };
  let left = amount;
  for (const m of [method, "cash", "credit", "other"] as MoneyMethod[]) {
    const take = Math.min(left, paid[m] - out[m]);
    if (take > 0) { out[m] += take; left -= take; }
  }
  return out;
}
