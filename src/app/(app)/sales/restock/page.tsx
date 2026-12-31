import { cookies } from "next/headers";
import { assertLoaded, loadFailed, missingSchema } from "@/lib/load-error";
import { requireProfile } from "@/lib/auth";
import { ACTIVE_STORE_COOKIE } from "@/lib/active-store-cookie";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isDemoMode } from "@/lib/mode";
import { LiveRefresh } from "@/components/live-refresh";
import { DemoSoldRestockPage } from "@/components/demo/demo-lazy";
import { SoldRestockView } from "@/components/views/sold-restock-view";
import { closedDayWindows, dayWindow, lastShiftWindows, parseSoldPeriod, type SoldWindow } from "@/lib/sold-restock";
import type { Item, Sale } from "@/lib/types";
import { getT } from "@/i18n/server";
import { ITEM_COLUMNS_NO_ALT, normalizeItem } from "@/lib/catalog";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("soldRestock.title")} · Binventory` };
}

type SP = { store?: string; period?: string; from?: string; to?: string };

export default async function SoldRestockPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const cookieStore = (await cookies()).get(ACTIVE_STORE_COOKIE)?.value;
  const raw = sp.store ?? cookieStore;
  const linkedStore = raw && /^[0-9a-f-]{36}$/i.test(raw) ? raw : undefined;
  const period = parseSoldPeriod(sp.period);
  if (isDemoMode) return <DemoSoldRestockPage store={linkedStore} period={period} from={sp.from} to={sp.to} />;
  const profile = await requireProfile();
  // Only owners get a store filter here; employees always follow the
  // top-nav store, so a stale ?store= link cannot move them.
  const activeStore = cookieStore && /^[0-9a-f-]{36}$/i.test(cookieStore) ? cookieStore : undefined;
  const store = profile.role === "owner" ? linkedStore : activeStore;
  const supabase = await createClient();
  const now = new Date();

  const [tzRes, storesRes] = await Promise.all([
    supabase.rpc("business_timezone"),
    supabase.from("stores").select("id, name, inventory_locked_at").order("name"),
  ]);
  assertLoaded("restock", storesRes);
  if (tzRes.error && !missingSchema(tzRes.error)) loadFailed("restock", tzRes.error);
  const tz = tzRes.data; const stores = storesRes.data;
  const timeZone = (tz as string) || "Asia/Jerusalem";
  const storeIds = store ? [store] : (stores ?? []).map((s) => s.id);

  let windows: SoldWindow[] = [];
  if (period === "shift" && storeIds.length) {
    // Employees only see their own clock entries: read the store's shifts with the
    // server key, limited to this business and the stores this person can open.
    const db = (await createAdminClient().catch(() => null)) ?? supabase;
    const since = new Date(now.getTime() - 31 * 86400000).toISOString();
    const shiftsRes = await db.from("time_entries").select("store_id, clock_in, clock_out")
      .eq("business_id", profile.business_id).in("store_id", storeIds)
      .or(`clock_out.is.null,clock_in.gte.${since}`).order("clock_in", { ascending: false }).limit(500);
    assertLoaded("restock-shifts", shiftsRes);
    windows = lastShiftWindows(shiftsRes.data ?? [], now);
  } else if (period === "closed" && storeIds.length) {
    const closingsRes = await supabase.from("store_closings").select("store_id, day").in("store_id", storeIds)
      .order("day", { ascending: false }).limit(200);
    if (closingsRes.error && !missingSchema(closingsRes.error)) loadFailed("restock-closings", closingsRes.error);
    windows = closedDayWindows((missingSchema(closingsRes.error) ? [] : closingsRes.data) ?? [], timeZone);
  } else if (period !== "shift" && period !== "closed") {
    windows = [{ store_id: store ?? null, ...dayWindow(period, timeZone, now, sp.from, sp.to) }];
  }

  const sales: Sale[] = [];
  await Promise.all(windows.map(async (w) => {
    for (let from = 0; from < 20000; from += 1000) {
      let q = supabase.from("sales").select("*").gte("created_at", w.from).lt("created_at", w.to)
        .order("created_at", { ascending: false }).range(from, from + 999);
      if (w.store_id) q = q.eq("store_id", w.store_id);
      const { data, error } = await q;
      if (error) loadFailed("restock-sales", error);
      if (!data) break;
      sales.push(...(data as Sale[]));
      if (data.length < 1000) break;
    }
  }));

  // How each sold variation stands now.
  const ids = [...new Set(sales.map((s) => s.item_id))];
  const items: Item[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const itemsRes = await supabase.from("items_with_status").select(ITEM_COLUMNS_NO_ALT).in("id", ids.slice(i, i + 200));
    assertLoaded("restock-items", itemsRes);
    items.push(...((itemsRes.data ?? []) as unknown as Record<string, unknown>[]).map(normalizeItem));
  }

  return (
    <>
      <SoldRestockView sales={sales} items={items} stores={stores ?? []} store={store} period={period}
        windows={windows} timeZone={timeZone} from={sp.from} to={sp.to} isOwner={profile.role === "owner"} />
      <LiveRefresh tables={["sales", "items"]} currentUserId={profile.id} />
    </>
  );
}
