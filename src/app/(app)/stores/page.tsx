import { requireProfile } from "@/lib/auth";
import { assertLoaded } from "@/lib/load-error";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/mode";
import { LiveRefresh } from "@/components/live-refresh";
import { DemoStoresPage } from "@/components/demo/demo-lazy";
import { StoresView, type StoreTodaySummary } from "@/components/views/stores-view";
import type { Store } from "@/lib/types";
import { getT } from "@/i18n/server";
import { isPiecesStore, type StoreType } from "@/lib/tags";
import { fetchAllPages } from "@/lib/catalog";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("nav.stores")} · Binventory` };
}

export default async function StoresPage() {
  if (isDemoMode) return <DemoStoresPage />;
  const profile = await requireProfile();
  const supabase = await createClient();
  const [storesRes, summaryRes, alertRes] = await Promise.all([
    supabase.from("stores").select("id, business_id, name, type, address, starts_at, ends_at, status, inventory_locked_at, created_at, store_type"),
    supabase.rpc("sales_summary"),
    // Paginated: alert counts must not truncate at 1,000 rows (BIN-02).
    fetchAllPages<{ store_id: string }>((from, to) => supabase.from("items_with_status")
      .select("store_id").eq("archived", false).neq("stock_status", "OK")
      .order("id").range(from, to) as never),
  ]);
  assertLoaded("stores", storesRes, summaryRes, alertRes);
  const stores = storesRes.data; const summary = summaryRes.data;
  const alertRows = alertRes.rows;
  const alerts: Record<string, number> = {};
  // A sold one-of-a-kind piece (vintage, jewelry…) isn't something to restock.
  const pieces = new Set((stores ?? []).filter((st) => isPiecesStore((st.store_type ?? "catalog") as StoreType)).map((st) => st.id));
  alertRows.forEach((r) => { if (!pieces.has(r.store_id)) alerts[r.store_id] = (alerts[r.store_id] ?? 0) + 1; });
  return (
    <>
      <StoresView stores={(stores ?? []) as Store[]} summary={(summary ?? []) as StoreTodaySummary[]}
        alertCounts={alerts} isOwner={profile.role === "owner"} />
      <LiveRefresh tables={["sales", "items", "stores"]} />
    </>
  );
}
