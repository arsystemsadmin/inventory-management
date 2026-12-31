import type { Item, StockStatus } from "@/lib/types";
import { normalizeIdentity } from "@/lib/normalize";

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
  "id, business_id, store_id, name, sku, category, size, color, price_cents, cost_cents, quantity, low_stock_threshold, archived, image_path, variant_image_path, variation_image_path, tags, location, brand, catalog_id, alt_name, alt_lang, alt_source, created_at, updated_at, stock_status";

/** ITEM_COLUMNS before migration 39 (no other-language name yet). */
export const ITEM_COLUMNS_NO_ALT =
  "id, business_id, store_id, name, sku, category, size, color, price_cents, cost_cents, quantity, low_stock_threshold, archived, image_path, variant_image_path, variation_image_path, tags, location, brand, catalog_id, created_at, updated_at, stock_status";

/** ITEM_COLUMNS without the optional-migration columns (pre-27/28/30/34). */
export const ITEM_COLUMNS_CORE =
  "id, business_id, store_id, name, sku, category, size, color, price_cents, cost_cents, quantity, low_stock_threshold, archived, image_path, variant_image_path, variation_image_path, created_at, updated_at, stock_status";

/** Insertable item columns (copy/catalog paths), no derived stock_status. */
export const ITEM_COPY_COLUMNS =
  "id, business_id, store_id, name, sku, category, size, color, price_cents, cost_cents, quantity, low_stock_threshold, archived, image_path, variant_image_path, variation_image_path, tags, location, brand, catalog_id, alt_name, alt_lang, alt_source";
export const ITEM_COPY_COLUMNS_NO_ALT =
  "id, business_id, store_id, name, sku, category, size, color, price_cents, cost_cents, quantity, low_stock_threshold, archived, image_path, variant_image_path, variation_image_path, tags, location, brand, catalog_id";

/** Drop the migration-39 columns from a column list (pre-migration retry). */
export const stripAltColumns = (cols: string) =>
  cols.replace(", alt_name, alt_lang, alt_source", "");
/** Drop every optional-migration column from a column list. */
export const stripOptionalColumns = (cols: string) =>
  stripAltColumns(cols).replace(", tags, location, brand, catalog_id", "");
/** Drop the migration-39 fields from an insert/update row. */
export function stripAltFields<T extends Record<string, unknown>>(row: T): T {
  const { alt_name: _a, alt_lang: _l, alt_source: _s, ...rest } = row;
  void _a; void _l; void _s;
  return rest as T;
}

export const missingColumn = (error: { code?: string } | null | undefined) =>
  error?.code === "PGRST204" || error?.code === "42703";

/** A fresh in-store EAN-13 code (starts with 2), like the DB trigger. */
export function newItemCode(): string {
  const d = "2" + Array.from({ length: 11 }, () => Math.floor(Math.random() * 10)).join("");
  const sum = [...d].reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0);
  return d + ((10 - (sum % 10)) % 10);
}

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
    // Keep undefined when the column is absent (pre-migration 39) so the
    // UI can hide the feature instead of showing "no translation".
    alt_name: "alt_name" in row ? item.alt_name ?? null : undefined,
    alt_lang: "alt_lang" in row ? item.alt_lang ?? null : undefined,
    alt_source: "alt_source" in row ? item.alt_source ?? null : undefined,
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

/**
 * ilike pattern that also finds identity variants of a name (BIN-17):
 * spaces and geresh/gershayim become wildcards, so a stored double-space
 * or straight-quote spelling is fetched too. Callers then keep only rows
 * whose normalizeIdentity matches — the pattern is a superset, never the
 * decision. (Stored niqqud still needs the client-side check; the DB
 * unique index itself is unchanged.)
 */
export const ilikeNamePattern = (v: string) =>
  normalizeIdentity(v).split(" ").map((tok) => ilikeExact(tok).replace(/[׳״]/g, "%")).join("%");

/** Identity normalization (BIN-17): geresh/space/NBSP/RTL-mark/niqqud-proof. */
const norm = normalizeIdentity;

/** Identity key matching items_variant_unique: store + name + size + color. */
export const variantKeyOf = (r: { store_id: string; name: string; size?: string | null; color?: string | null }) =>
  [r.store_id, norm(r.name), norm(r.size), norm(r.color)].join("|");

/**
 * Catalog identity keys (BIN-18): a variation is the same catalog product
 * when EITHER its catalog_id matches OR its normalized name+size+color
 * does. Checking only one key missed copies whose target row predates
 * catalog_id (or vice versa) and the insert then hit the unique index.
 */
export const catalogKeysOf = (r: { name: string; size?: string | null; color?: string | null; catalog_id?: string | null }) => [
  ...(r.catalog_id ? [`id:${r.catalog_id}`] : []),
  `var:${[norm(r.name), norm(r.size), norm(r.color)].join("|")}`,
];
/** Grouping key for catalog listings: catalog_id when present. */
export const catalogKeyOf = (r: { name: string; size?: string | null; color?: string | null; catalog_id?: string | null }) =>
  r.catalog_id ? `id:${r.catalog_id}` : catalogKeysOf(r)[0];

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
