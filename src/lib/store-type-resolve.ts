import { STORE_TYPES, type StoreType } from "@/lib/tags";

/**
 * Which store you're working in and what kind of store it is. Pure, so the
 * server (to load what a screen needs) and the browser (to pick the screen)
 * reach the same answer.
 */

/** A store type string from the database, or the fallback when unknown / missing. */
export const asStoreType = (v: unknown, fallback: StoreType = "catalog"): StoreType =>
  STORE_TYPES.includes(v as StoreType) ? (v as StoreType) : fallback;

/** Cookie value (if still valid) > saved default store > all stores. */
export function resolveActiveStore(cookie: string | undefined, defaultStoreId: string | null | undefined, storeIds: string[]) {
  if (cookie === "all") return "";
  if (cookie && storeIds.includes(cookie)) return cookie;
  if (defaultStoreId && storeIds.includes(defaultStoreId)) return defaultStoreId;
  return storeIds.length === 1 ? storeIds[0] : "";
}


type TypedStore = { id: string; status: string; type?: StoreType };

/** The type of one store ("catalog" when unknown). */
export function storeTypeOf(stores: TypedStore[], storeId: string | null | undefined): StoreType {
  return stores.find((s) => s.id === storeId)?.type ?? "catalog";
}

/** One store's type, or for "All stores" ("") the open stores' shared type (retail when they differ). */
export function selectionType(stores: TypedStore[], storeId: string): StoreType {
  if (storeId) return storeTypeOf(stores, storeId);
  const open = stores.filter((s) => s.status !== "closed");
  const types = new Set((open.length ? open : stores).map((s) => s.type ?? "catalog"));
  return types.size === 1 ? [...types][0] : "catalog";
}
