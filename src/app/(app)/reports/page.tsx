import { redirect } from "next/navigation";
import { loadFailed } from "@/lib/load-error";
import { requireOwner } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/mode";
import { activeStoreContext } from "@/lib/store-type-server";
import { RackReport, type ReportSale } from "@/components/modules/pieces/rack-report";
import { REPORT_PERIODS, type ReportPeriod } from "@/lib/store-modules";
import { DemoReportsPage } from "@/components/demo/demo-lazy";
import { LiveRefresh } from "@/components/live-refresh";
import type { Item } from "@/lib/types";
import { getT } from "@/i18n/server";
import { fetchAllPages, ITEM_COLUMNS_NO_ALT, normalizeItem } from "@/lib/catalog";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("nav.reports")} · Binventory` };
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const { days } = await searchParams;
  const period = (REPORT_PERIODS.find((p) => String(p) === days) ?? 30) as ReportPeriod;
  if (isDemoMode) return <DemoReportsPage period={period} />;
  const profile = await requireOwner();
  const ctx = await activeStoreContext(profile);
  // Only kinds of store with their own report have this page.
  if (ctx.module.reports === "none") redirect("/dashboard");

  const supabase = await createClient();
  const since = new Date(Date.now() - period * 86_400_000).toISOString();
  const loadItems = async (): Promise<Item[]> => {
    const { rows, error } = await fetchAllPages<Record<string, unknown>>((from, to) => {
      let q = supabase.from("items_with_status").select(ITEM_COLUMNS_NO_ALT)
        .eq("archived", false).order("created_at").order("id").range(from, to);
      if (ctx.storeId) q = q.eq("store_id", ctx.storeId);
      return q as never;
    });
    if (error) loadFailed("reports-items", error);
    return rows.map(normalizeItem);
  };
  const loadSales = async (): Promise<ReportSale[]> => {
    // BIN-14: per-item aggregation in SQL (migration 40); row fallback
    // before it runs.
    const rpc = await supabase.rpc("report_sales_by_item", {
      p_since: since, p_store: ctx.storeId ?? null,
    });
    if (!rpc.error && rpc.data) {
      return (rpc.data as { item_id: string; units: number; cents: number; day_sum: number; day_n: number }[])
        .map((r) => ({
          item_id: r.item_id, created_at: since, total_cents: Number(r.cents),
          quantity: Number(r.units), day_sum: Number(r.day_sum), day_n: Number(r.day_n),
        }));
    }
    const all: ReportSale[] = [];
    for (let from = 0; from < 20000; from += 1000) {
      let q = supabase.from("sales").select("item_id, created_at, total_cents, quantity").is("voided_at", null)
        .gte("created_at", since).order("created_at").range(from, from + 999);
      if (ctx.storeId) q = q.eq("store_id", ctx.storeId);
      const { data, error } = await q;
      if (error) loadFailed("reports-sales", error);
      all.push(...((data ?? []) as ReportSale[]));
      if (!data || data.length < 1000) break;
    }
    return all;
  };
  const [items, sales] = await Promise.all([loadItems(), loadSales()]);
  return (
    <>
      <RackReport items={items} sales={sales} period={period} asOf={new Date().toISOString()} />
      <LiveRefresh tables={["sales", "items"]} />
    </>
  );
}
