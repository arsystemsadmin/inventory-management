import { cookies } from "next/headers";
import { requireProfile } from "@/lib/auth";
import { ACTIVE_STORE_COOKIE } from "@/lib/active-store-cookie";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/mode";
import { LiveRefresh } from "@/components/live-refresh";
import { DemoSalesPage } from "@/components/demo/demo-pages";
import { SalesView } from "@/components/views/sales-view";
import { parseSalesRange, salesRangeStart } from "@/lib/sales-range";
import type { Sale } from "@/lib/types";
import type { PaymentEvent } from "@/lib/payments/types";
import type { SaleRefund } from "@/lib/sale-change";
import { getT } from "@/i18n/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadReceiptSettings } from "@/lib/receipts/issue";
import { toReceiptInfo, type ReceiptInfo, type ReceiptRow } from "@/lib/receipts/types";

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
  const loadSales = async () => {
    const all: Sale[] = [];
    for (let from = 0; from < 20000; from += 1000) {
      let q = supabase.from("sales").select("*").gte("created_at", since)
        .lt("created_at", until ?? "9999-12-31T00:00:00.000Z")
        .order("created_at", { ascending: false }).range(from, from + 999);
      if (store) q = q.eq("store_id", store);
      const { data, error } = await q;
      if (error || !data) break;
      all.push(...(data as Sale[]));
      if (data.length < 1000) break;
    }
    return all;
  };

  const [sales, { data: stores }, { data: people }, { data: pendingVoids }, unmatchedRes, terminalsRes] = await Promise.all([
    loadSales(),
    supabase.from("stores").select("id, name").order("name"),
    supabase.from("profiles").select("id, full_name"),
    supabase.from("approval_requests").select("sale_id").eq("kind", "void_sale").eq("status", "pending"),
    // Card terminals (migration 19): payments waiting to be matched. Errors (no table yet) = none.
    (() => {
      let q = supabase.from("payment_events").select("*").eq("status", "unmatched").eq("kind", "payment")
        .order("occurred_at", { ascending: false }).limit(100);
      if (store) q = q.eq("store_id", store);
      return q;
    })(),
    supabase.from("payment_terminals").select("id, name"),
  ]);

  // Receipts (migration 20). Errors (no table yet) = none.
  const [{ data: receiptRows }, receiptSettings, refundsRes] = await Promise.all([
    supabase.from("receipts").select("*").gte("created_at", since).limit(5000),
    createAdminClient().then((a) => (a ? loadReceiptSettings(a, profile.business_id) : null)).catch(() => null),
    // Refunds (migration 25). Errors (no table yet) = none.
    (() => {
      let q = supabase.from("sale_refunds").select("*").gte("created_at", since).order("created_at", { ascending: false }).limit(2000);
      if (store) q = q.eq("store_id", store);
      return q;
    })(),
  ]);
  const receipts: Record<string, ReceiptInfo> = Object.fromEntries(
    ((receiptRows ?? []) as ReceiptRow[]).map((r) => [r.sale_ref, toReceiptInfo(r)]),
  );

  return (
    <>
      <SalesView
        sales={sales}
        stores={stores ?? []}
        peopleNames={Object.fromEntries((people ?? []).map((p) => [p.id, p.full_name]))}
        pendingVoidIds={(pendingVoids ?? []).map((r) => r.sale_id)}
        isOwner={profile.role === "owner"}
        range={range}
        from={from}
        to={to}
        store={store}
        asOf={new Date().toISOString()}
        unmatched={(unmatchedRes.error ? [] : unmatchedRes.data ?? []) as PaymentEvent[]}
        terminalNames={Object.fromEntries((terminalsRes.error ? [] : terminalsRes.data ?? []).map((x) => [x.id, x.name]))}
        receipts={receipts}
        receiptsOn={!!receiptSettings && receiptSettings.provider !== "none"}
        refunds={(refundsRes.error ? [] : refundsRes.data ?? []) as SaleRefund[]}
      />
      <LiveRefresh tables={["sales", "payment_events", "receipts", "sale_refunds"]} toastSales={profile.role === "owner"} currentUserId={profile.id} />
    </>
  );
}
