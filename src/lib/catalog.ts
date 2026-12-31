import type { Item, StockStatus } from "@/lib/types";

/**
 * Catalog loading discipline (BIN-02/10/13): PostgREST caps every response
 * at 1,000 rows (supabase/config.toml max_rows), so an unbounded catalog
 * select silently truncates — Hebrew names sort after Latin ones and vanish
 * first. Every catalog read therefore either range-paginates at PAGE_SIZE
 * or is a targeted lookup (in(name/sku/catalog_id/id)), and selects slim
 * columns instead of "*".
 */
export const CATALOG_PAGE_SIZE = 1000;

/** Columns the UI needs. Excludes created_by/updated_by audit fields. */
export const ITEM_COLUMNS =
  "id, business_id, store_id, name, sku, category, size, color, price_cents, cost_cents, quantity, low_stock_threshold, archived, image_path, variant_image_path, variation_image_path, tags, location, brand, catalog_id, created_at, updated_at, stock_status";

/** ITEM_COLUMNS without the optional-migration columns (pre-27/28/30/34). */
export const ITEM_COLUMNS_CORE =
  "id, business_id, store_id, name, sku, category, size, color, price_cents, cost_cents, quantity, low_stock_threshold, archived, image_path, variant_image_path, variation_image_path, created_at, updated_at, stock_status";

/** Insertable item columns (copy/catalog paths), no derived stock_status. */
export const ITEM_COPY_COLUMNS =
  "id, business_id, store_id, name, sku, category, size, color, price_cents, cost_cents, quantity, low_stock_threshold, archived, image_path, variant_image_path, variation_image_path, tags, location, brand, catalog_id";

export const missingColumn = (error: { code?: string } | null | undefined) =>
  error?.code === "PGRST204" || error?.code === "42703";

/** Same rule as public.stock_status in the database. */
export function stockStatusOf(quantity: number, threshold: number): StockStatus {
  if (quantity <= 0) return "OUT";
  if (quantity <= threshold / 2) return "CRITICAL";
  if (quantity <= threshold) return "LOW";
  return "OK";
}

/** Fill optional fields a slim/pre-migration row may not carry. */
export function normalizeItem(row: Record<string, unknown>): Item {
  const item = row as unknown as Item;
  return {
    ...item,
    tags: item.tags ?? [],
    location: item.location ?? null,
    brand: item.brand ?? null,
    catalog_id: item.catalog_id ?? null,
    stock_status: item.stock_status ?? stockStatusOf(item.quantity ?? 0, item.low_stock_threshold ?? 0),
  };
}

type PageResult<T> = { data: T[] | null; error: { code?: string; message?: string } | null };

/**
 * Reads every row of a query in PAGE_SIZE ranges. `makePage(from, to)`
 * must apply a stable order (name + id, or created_at + id) plus
 * .range(from, to); without a stable order pages can overlap or skip.
 */
export async function fetchAllPages<T>(
  makePage: (from: number, to: number) => PromiseLike<PageResult<T>>,
): Promise<{ rows: T[]; error: PageResult<T>["error"] }> {
  const rows: T[] = [];
  for (let from = 0; ; from += CATALOG_PAGE_SIZE) {
    const { data, error } = await makePage(from, from + CATALOG_PAGE_SIZE - 1);
    if (error) return { rows, error };
    rows.push(...(data ?? []));
    if (!data || data.length < CATALOG_PAGE_SIZE) return { rows, error: null };
  }
}

/** Escape a value for an exact-match ilike (case-insensitive identity). */
export const ilikeExact = (v: string) => v.replace(/[%_\\]/g, "\\$&");

const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();

/** Identity key matching items_variant_unique: store + name + size + color. */
export const variantKeyOf = (r: { store_id: string; name: string; size?: string | null; color?: string | null }) =>
  [r.store_id, norm(r.name), norm(r.size), norm(r.color)].join("|");

/**
 * Within-batch dedupe (BIN-06, server side): two rows for the same
 * variation in one insert would hit the unique index and fail the whole
 * card. Merge them instead — quantities add up, first row's fields win,
 * a barcode on either row is kept. Two different barcodes for one
 * variation is a real clash and is reported, not merged away.
 */
export function dedupeCreateRows<T extends {
  store_id: string; name: string; size?: string | null; color?: string | null;
  quantity: number; sku?: string | null;
}>(rows: T[]): { rows: T[]; skuClash: string | null } {
  const byKey = new Map<string, T>();
  for (const r of rows) {
    const key = variantKeyOf(r);
    const prev = byKey.get(key);
    if (!prev) { byKey.set(key, { ...r }); continue; }
    const a = norm(prev.sku), b = norm(r.sku);
    if (a && b && a !== b) return { rows: [], skuClash: (r.sku ?? "").trim() };
    prev.quantity += r.quantity;
    if (!a && b) prev.sku = r.sku;
  }
  return { rows: [...byKey.values()], skuClash: null };
}

/** Merge returned/patched rows into a catalog list, newest updated_at wins. */
export function mergeItemRows(current: Item[], incoming: Item[]): Item[] {
  if (!incoming.length) return current;
  const byId = new Map(current.map((i) => [i.id, i]));
  for (const row of incoming) {
    const prev = byId.get(row.id);
    if (!prev || (row.updated_at ?? "") >= (prev.updated_at ?? "")) byId.set(row.id, normalizeItem(row as unknown as Record<string, unknown>));
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
