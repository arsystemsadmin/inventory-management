import { requireProfile } from "@/lib/auth";
import { assertLoaded } from "@/lib/load-error";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/mode";
import { LiveRefresh } from "@/components/live-refresh";
import { DemoApprovalsPage } from "@/components/demo/demo-lazy";
import { ApprovalsView, type ApprovalReq } from "@/components/views/approvals-view";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("nav.approvals")} · Binventory` };
}

export default async function ApprovalsPage() {
  if (isDemoMode) return <DemoApprovalsPage />;
  const profile = await requireProfile();
  const supabase = await createClient();
  const reqsRes = await supabase.from("approval_requests").select("*").order("requested_at", { ascending: false }).limit(100);
  assertLoaded("approvals", reqsRes);
  const reqs = (reqsRes.data ?? []) as ApprovalReq[];
  const itemIds = reqs.map((r) => r.item_id).filter(Boolean) as string[];
  const saleIds = reqs.map((r) => r.sale_id).filter(Boolean) as string[];
  const [itemsRes, salesRes, storesRes, peopleRes] = await Promise.all([
    itemIds.length ? supabase.from("items").select("id, store_id, name, size, color, sku, category, price_cents, cost_cents, quantity, low_stock_threshold, archived, image_path, brand, tags, location").in("id", itemIds) : Promise.resolve({ data: [], error: null }),
    saleIds.length ? supabase.from("sales").select("*").in("id", saleIds) : Promise.resolve({ data: [], error: null }),
    supabase.from("stores").select("id, name"),
    supabase.from("profiles").select("id, full_name"),
  ]);
  assertLoaded("approvals", itemsRes, salesRes, storesRes, peopleRes);
  const items = itemsRes.data; const sales = salesRes.data;
  const stores = storesRes.data; const people = peopleRes.data;
  return (
    <>
      <ApprovalsView
        reqs={reqs}
        items={items ?? []}
        sales={sales ?? []}
        storeNames={Object.fromEntries((stores ?? []).map((s) => [s.id, s.name]))}
        peopleNames={Object.fromEntries((people ?? []).map((p) => [p.id, p.full_name]))}
        isOwner={profile.role === "owner"}
      />
      <LiveRefresh tables={["approval_requests"]} />
    </>
  );
}
