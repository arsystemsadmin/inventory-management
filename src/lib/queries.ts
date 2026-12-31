import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { Item, Movement, Sale } from "@/lib/types";
import type { InventoryStore } from "@/components/inventory/inventory-view";
import {
  fetchAllPages, ilikeNamePattern, ITEM_COLUMNS, ITEM_COLUMNS_CORE, ITEM_COLUMNS_NO_ALT, missingColumn, normalizeItem,
} from "@/lib/catalog";
import { normalizeIdentity } from "@/lib/normalize";
import { loadFailed } from "@/lib/load-error";

export { assertLoaded, loadFailed, missingSchema } from "@/lib/load-error";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * Every catalog row visible to the caller (RLS does the scoping), slim
 * columns, range-paginated so nothing truncates at the 1,000-row PostgREST
 * cap (BIN-02). Ordered by name + id for stable pages. Optionally scoped
 * to one store; screens that derive the store client-side (instant store
 * switch) load all visible stores once.
 */
export async function loadCatalogItems(supabase: Supabase, storeId?: string): Promise<Item[]> {
  const load = (columns: string) => fetchAllPages<Record<string, unknown>>((from, to) => {
    let q = supabase.from("items_with_status").select(columns)
      .order("name").order("id").range(from, to);
    if (storeId) q = q.eq("store_id", storeId);
    return q as never;
  });
  let { rows, error } = await load(ITEM_COLUMNS);
  if (error && missingColumn(error)) ({ rows, error } = await load(ITEM_COLUMNS_NO_ALT));
  if (error && missingColumn(error)) ({ rows, error } = await load(ITEM_COLUMNS_CORE));
  if (error) loadFailed("catalog", error);
  return rows.map(normalizeItem);
}

/** Items + stores visible to the caller (RLS does the scoping). */
export async function loadInventory(storeId?: string) {
  const supabase = await createClient();
  let storesQ = supabase.from("stores").select("id, business_id, name, inventory_locked_at, status").order("name");
  if (storeId) storesQ = storesQ.eq("id", storeId);
  const [items, storesRes] = await Promise.all([loadCatalogItems(supabase, storeId), storesQ]);
  if (storesRes.error) loadFailed("stores", storesRes.error);
  return { items, stores: (storesRes.data ?? []) as InventoryStore[] };
}

/** When each sold-out piece last sold and for how much (Sold tab of the rack). */
export async function loadSoldPieces(itemIds: string[]) {
  const out: Record<string, { at: string; cents: number }> = {};
  if (!itemIds.length) return out;
  const supabase = await createClient();
  // Chunks keep the request URL short; each chunk paginates so a piece
  // sold many times cannot push another piece's last sale past the cap.
  for (let i = 0; i < itemIds.length && i < 4000; i += 200) {
    const ids = itemIds.slice(i, i + 200);
    const { rows, error } = await fetchAllPages<{ item_id: string; created_at: string; total_cents: number }>((from, to) =>
      supabase.from("sales").select("item_id, created_at, total_cents")
        .in("item_id", ids).is("voided_at", null)
        .order("created_at", { ascending: true }).order("id").range(from, to) as never);
    if (error) loadFailed("sold-pieces", error);
    for (const s of rows) out[s.item_id] = { at: s.created_at, cents: s.total_cents };
  }
  return out;
}

/**
 * Everything a product or color page needs, starting from any one variation
 * id: every variation of that product (same store + name, removed ones too),
 * the store, and recent sales and stock changes. RLS scopes all of it.
 */
export async function loadProductDetail(id: string) {
  const supabase = await createClient();
  let anchorRes = await supabase.from("items_with_status").select(ITEM_COLUMNS).eq("id", id).maybeSingle();
  if (anchorRes.error && missingColumn(anchorRes.error)) {
    anchorRes = await supabase.from("items_with_status").select(ITEM_COLUMNS_NO_ALT).eq("id", id).maybeSingle();
  }
  if (anchorRes.error && missingColumn(anchorRes.error)) {
    anchorRes = await supabase.from("items_with_status").select(ITEM_COLUMNS_CORE).eq("id", id).maybeSingle();
  }
  if (anchorRes.error) loadFailed("product", anchorRes.error);
  if (!anchorRes.data) return null; // genuinely not found / not visible
  const a = normalizeItem(anchorRes.data as Record<string, unknown>);
  const loadSiblings = (columns: string) => fetchAllPages<Record<string, unknown>>((from, to) =>
    supabase.from("items_with_status").select(columns)
      .eq("store_id", a.store_id).ilike("name", ilikeNamePattern(a.name))
      .order("name").order("id").range(from, to) as never);
  const [siblingsRes, storeRes, peopleRes, storesRes] = await Promise.all([
    loadSiblings(ITEM_COLUMNS).then(async (r) => {
      if (r.error && missingColumn(r.error)) r = await loadSiblings(ITEM_COLUMNS_NO_ALT);
      if (r.error && missingColumn(r.error)) r = await loadSiblings(ITEM_COLUMNS_CORE);
      return r;
    }),
    supabase.from("stores").select("id, business_id, name, inventory_locked_at, status").eq("id", a.store_id).maybeSingle(),
    supabase.from("profiles").select("id, full_name"),
    supabase.from("stores").select("id, business_id, name, inventory_locked_at, status").order("name"),
  ]);
  if (siblingsRes.error) loadFailed("product-variations", siblingsRes.error);
  if (storeRes.error) loadFailed("product-store", storeRes.error);
  if (peopleRes.error) loadFailed("people", peopleRes.error);
  if (storesRes.error) loadFailed("product-stores", storesRes.error);
  const store = storeRes.data;
  const people = peopleRes.data;
  const key = normalizeIdentity(a.name);
  const siblings = siblingsRes.rows.map(normalizeItem).filter((s) => normalizeIdentity(s.name) === key);
  const ids = siblings.map((s) => s.id);
  const [salesRes, movementsRes] = await Promise.all([
    supabase.from("sales")
      .select("id, business_id, store_id, item_id, sold_by, item_name, size, color, quantity, unit_price_cents, total_cents, created_at, voided_at, payment_method, cash_cents, credit_cents, cart_id, other_cents, payment_other, proof_path, edited_at, refunded_qty")
      .in("item_id", ids).order("created_at", { ascending: false }).limit(500),
    supabase.from("inventory_movements").select("id, item_id, delta, quantity_after, reason, actor_id, created_at")
      .in("item_id", ids).order("created_at", { ascending: false }).limit(300),
  ]);
  if (salesRes.error) loadFailed("product-sales", salesRes.error);
  if (movementsRes.error) loadFailed("product-movements", movementsRes.error);
  const sales = salesRes.data;
  const movements = movementsRes.data;
  return {
    anchor: a,
    siblings,
    store: (store as InventoryStore | null) ?? null,
    stores: (storesRes.data ?? []) as InventoryStore[],
    sales: (sales ?? []) as Sale[],
    movements: (movements ?? []) as Movement[],
    peopleNames: Object.fromEntries((people ?? []).map((p) => [p.id, p.full_name])) as Record<string, string>,
  };
}
export type ProductDetail = NonNullable<Awaited<ReturnType<typeof loadProductDetail>>>;
