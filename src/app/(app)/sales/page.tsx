import { cookies } from "next/headers";
import { assertLoaded, loadFailed, missingSchema } from "@/lib/load-error";
import { requireProfile } from "@/lib/auth";
import { ACTIVE_STORE_COOKIE } from "@/lib/active-store-cookie";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/mode";
import { LiveRefresh } from "@/components/live-refresh";
import { DemoSalesPage } from "@/components/demo/demo-lazy";
import { SalesView } from "@/components/views/sales-view";
import { parseSalesRange, salesRangeStart } from "@/lib/sales-range";
import type { Sale } from "@/lib/types";
import type { PaymentEvent } from "@/lib/payments/types";
import type { SaleRefund } from "@/lib/sale-change";
import { getT } from "@/i18n/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadReceiptSettings } from "@/lib/receipts/issue";
import { toReceiptInfo, type ReceiptInfo, type ReceiptRow } from "@/lib/receipts/types";
import { SALES_SHIPPED_CAP, summarizeSales, summaryBucket, type SalesSummary } from "@/lib/sales-summary";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("nav.sales")} · Binventory` };
}

export default async function SalesPage({ searchParams }: { searchParams: Promise<{ store?: string; range?: string; from?: string; to?: string }> }) {
  const sp = await searchParams;
  // No store in the link: use the store you're working in (an explicit "All stores" sends store=).
  const cookieStore = (await cookies()).get(ACTIVE_STORE_COOKIE)?.value;
  const raw = sp.store ?? cookieStore;
  const linkedStore = raw && /^[0-9a-f-]{36}$/i.test(raw) ? raw : undefined;
  if (isDemoMode) return <DemoSalesPage store={linkedStore} range={sp.range} from={sp.from} to={sp.to} />;
  const profile = await requireProfile();
  // Only owners get a Sales store filter; employees always follow the
  // top-nav store, so a stale ?store= link cannot move them.
  const activeStore = cookieStore && /^[0-9a-f-]{36}$/i.test(cookieStore) ? cookieStore : undefined;
  const store = profile.role === "owner" ? linkedStore : activeStore;
  const range = parseSalesRange(sp.range);
  const supabase = await createClient();

  // The API returns at most 1000 rows per request: page through the period
  // (capped) so totals and the chart cover every sale.
  const ymdOk = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
  const from = ymdOk(sp.from) && ymdOk(sp.to) && sp.from! <= sp.to! ? sp.from : undefined;
  const to = from ? sp.to : undefined;
  const since = from ? new Date(`${from}T00:00:00`).toISOString() : salesRangeStart(range).toISOString();
  const until = to ? new Date(new Date(`${to}T00:00:00`).getTime() + 86400000).toISOString() : undefined;
  // BIN-14: ship at most SALES_SHIPPED_CAP newest slim rows for the list;
  // totals/chart come from the SQL summary (migration 40), with a
  // row-computed fallback before it runs (exact under the cap).
  const SALE_COLUMNS =
    "id, store_id, item_id, sold_by, item_name, size, color, quantity, unit_price_cents, total_cents, created_at, voided_at, payment_method, cash_cents, credit_cents, cart_id, other_cents, payment_other, proof_path, edited_at, refunded_qty";
  const bucket = summaryBucket(new Date(since), until ? new Date(until) : new Date());
  const loadSales = async (): Promise<{ rows: Sale[]; totalRows: number }> => {
    const all: Sale[] = [];
    let totalRows = 0;
    for (let from = 0; from < SALES_SHIPPED_CAP; from += 1000) {
      let q = supabase.from("sales").select(SALE_COLUMNS, { count: "exact" }).gte("created_at", since)
        .lt("created_at", until ?? "9999-12-31T00:00:00.000Z")
        .order("created_at", { ascending: false }).range(from, from + 999);
      if (store) q = q.eq("store_id", store);
      const { data, error, count } = await q;
      if (error) loadFailed("sales", error);
      if (count != null) totalRows = count;
      if (!data) break;
      all.push(...(data as unknown as Sale[]));
      if (data.length < 1000) break;
    }
    return { rows: all, totalRows: Math.max(totalRows, all.length) };
  };
  const loadSummary = async (): Promise<SalesSummary | null> => {
    const { data, error } = await supabase.rpc("sales_period_summary", {
      p_since: since, p_until: until ?? null, p_store: store ?? null, p_bucket: bucket,
    });
    if (error || !data) return null; // pre-migration: caller falls back
    return data as SalesSummary;
  };

  const [loaded, rpcSummary, storesRes, peopleRes, pendingRes, unmatchedRes, terminalsRes] = await Promise.all([
    loadSales(),
    loadSummary(),
    supabase.from("stores").select("id, name").order("name"),
    supabase.from("profiles").select("id, full_name"),
    supabase.from("approval_requests").select("sale_id").eq("kind", "void_sale").eq("status", "pending"),
    // Card terminals (migration 19): payments waiting to be matched. Errors (no table yet) = none.
    (() => {
      let q = supabase.from("payment_events")
        .select("id, kind, amount_cents, currency, card_brand, card_last4, occurred_at, status, note, terminal_id, store_id, provider, cart_id")
        .eq("status", "unmatched").eq("kind", "payment")
        .order("occurred_at", { ascending: false }).limit(100);
      if (store) q = q.eq("store_id", store);
      return q;
    })(),
    supabase.from("payment_terminals").select("id, name"),
  ]);

  assertLoaded("sales", storesRes, peopleRes, pendingRes);
  for (const r of [unmatchedRes, terminalsRes]) {
    if (r.error && !missingSchema(r.error)) loadFailed("sales-payments", r.error);
  }
  const stores = storesRes.data; const people = peopleRes.data; const pendingVoids = pendingRes.data;
  // Receipts (migration 20). No table yet = none; other errors throw.
  const [receiptsRes, receiptSettings, refundsRes] = await Promise.all([
    (() => {
      // Slim columns only: never ship public_token/customer to the phone.
      let q = supabase.from("receipts")
        .select("id, sale_ref, provider, status, number, url, error")
        .gte("created_at", since).order("created_at", { ascending: false }).limit(SALES_SHIPPED_CAP);
      if (store) q = q.eq("store_id", store);
      return q;
    })(),
    createAdminClient().then((a) => (a ? loadReceiptSettings(a, profile.business_id) : null)).catch(() => null),
    // Refunds (migration 25). Errors (no table yet) = none.
    (() => {
      let q = supabase.from("sale_refunds")
        .select("id, store_id, sale_id, sale_ref, item_id, item_name, size, color, quantity, amount_cents, method, payment_other, reason, refunded_by, created_at")
        .gte("created_at", since).order("created_at", { ascending: false }).limit(SALES_SHIPPED_CAP);
      if (store) q = q.eq("store_id", store);
      return q;
    })(),
  ]);
  for (const r of [receiptsRes, refundsRes]) {
    if (r.error && !missingSchema(r.error)) loadFailed("sales-receipts", r.error);
  }
  const receiptRows = missingSchema(receiptsRes.error) ? [] : receiptsRes.data;
  const receipts: Record<string, ReceiptInfo> = Object.fromEntries(
    ((receiptRows ?? []) as unknown as ReceiptRow[]).map((r) => [r.sale_ref, toReceiptInfo(r)]),
  );

  return (
    <>
      <SalesView
        sales={loaded.rows}
        summary={rpcSummary ?? summarizeSales(loaded.rows, bucket)}
        summaryExact={!!rpcSummary || loaded.totalRows <= loaded.rows.length}
        truncated={loaded.totalRows > loaded.rows.length}
        stores={stores ?? []}
        peopleNames={Object.fromEntries((people ?? []).map((p) => [p.id, p.full_name]))}
        pendingVoidIds={(pendingVoids ?? []).map((r) => r.sale_id)}
        isOwner={profile.role === "owner"}
        range={range}
        from={from}
        to={to}
        store={store}
        asOf={new Date().toISOString()}
        unmatched={((missingSchema(unmatchedRes.error) ? [] : unmatchedRes.data) ?? []) as unknown as PaymentEvent[]}
        terminalNames={Object.fromEntries(((missingSchema(terminalsRes.error) ? [] : terminalsRes.data) ?? []).map((x) => [x.id, x.name]))}
        receipts={receipts}
        receiptsOn={!!receiptSettings && receiptSettings.provider !== "none"}
        refunds={((missingSchema(refundsRes.error) ? [] : refundsRes.data) ?? []) as unknown as SaleRefund[]}
      />
      <LiveRefresh tables={["sales", "payment_events", "receipts", "sale_refunds"]} toastSales={profile.role === "owner"} currentUserId={profile.id} />
    </>
  );
}
