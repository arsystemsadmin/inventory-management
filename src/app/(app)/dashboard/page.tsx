import { requireOwner } from "@/lib/auth";
import { assertLoaded, loadFailed, missingSchema } from "@/lib/load-error";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/mode";
import { LiveRefresh } from "@/components/live-refresh";
import { DemoDashboardPage } from "@/components/demo/demo-lazy";
import { DashboardView, type DashboardSummary } from "@/components/views/dashboard-view";
import { PAY_REFRESH_MS, type ShiftWithPay } from "@/lib/time";
import type { Sale } from "@/lib/types";
import { getT } from "@/i18n/server";
import { isPiecesStore, type StoreType } from "@/lib/tags";
import { ITEM_COLUMNS_NO_ALT, normalizeItem } from "@/lib/catalog";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("nav.dashboard")} · Binventory` };
}

export default async function DashboardPage() {
  if (isDemoMode) return <DemoDashboardPage />;
  const profile = await requireOwner();
  const supabase = await createClient();
  const weekRes = await supabase.rpc("business_period_start", { p_period: "week" });
  assertLoaded("dashboard", weekRes);
  const weekStart = weekRes.data;
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString();

  const [summaryRes, alertsRes, openRes, payrollRes, pendingRes, recentRes, peopleRes, storesRes, bizRes] = await Promise.all([
    supabase.rpc("sales_summary"),
    supabase.from("items_with_status").select(ITEM_COLUMNS_NO_ALT).eq("archived", false).neq("stock_status", "OK").order("name").order("id").limit(200),
    supabase.from("time_entries_with_pay").select("*").eq("is_open", true),
    supabase.rpc("payroll_report", { p_from: weekStart, p_to: tomorrow }),
    supabase.from("approval_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
    supabase.from("sales").select("*").is("voided_at", null).order("created_at", { ascending: false }).limit(10),
    supabase.from("profiles").select("id, full_name"),
    supabase.from("stores").select("id, store_type"),
    supabase.from("businesses").select("store_type").eq("id", profile.business_id).maybeSingle(),
  ]);
  assertLoaded("dashboard", summaryRes, alertsRes, openRes, payrollRes, pendingRes, recentRes, peopleRes);
  if (storesRes.error && !missingSchema(storesRes.error)) loadFailed("dashboard-stores", storesRes.error);
  if (bizRes.error && !missingSchema(bizRes.error)) loadFailed("dashboard-business", bizRes.error);
  // A sold one-of-a-kind piece (vintage, jewelry…) isn't something to restock.
  const piecesStores = new Set(((storesRes.data ?? []) as { id: string; store_type?: string | null }[])
    .filter((st) => isPiecesStore((st.store_type ?? bizRes.data?.store_type ?? "catalog") as StoreType)).map((st) => st.id));
  const alerts = ((alertsRes.data ?? []) as unknown as Record<string, unknown>[]).map(normalizeItem).filter((i) => !piecesStores.has(i.store_id));

  return (
    <>
      <DashboardView
        summary={(summaryRes.data ?? []) as DashboardSummary[]}
        alerts={alerts}
        openShifts={(openRes.data ?? []) as ShiftWithPay[]}
        weekPayrollCents={((payrollRes.data ?? []) as { amount_cents: number }[]).reduce((n, p) => n + Number(p.amount_cents), 0)}
        pendingApprovals={pendingRes.count ?? 0}
        recent={(recentRes.data ?? []) as Sale[]}
        peopleNames={Object.fromEntries((peopleRes.data ?? []).map((p) => [p.id, p.full_name]))}
        asOf={new Date().toISOString()}
      />
      <LiveRefresh tables={["sales", "items", "time_entries", "approval_requests"]} intervalMs={PAY_REFRESH_MS} toastSales currentUserId={profile.id} />
    </>
  );
}
