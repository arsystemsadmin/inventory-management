"use client";

import { useEffect, useRef, useState } from "react";
import type { Item } from "@/lib/types";
import {
  fetchAllPages, ITEM_COLUMNS, ITEM_COLUMNS_CORE, ITEM_COLUMNS_NO_ALT, mergeItemRows, missingColumn, normalizeItem,
} from "@/lib/catalog";
import { isDemoMode } from "@/lib/mode";

/**
 * Client catalog cache (BIN-10): stale-while-revalidate keyed by
 * business + store, memory-only (never shared/persisted, so authenticated
 * data cannot leak across users on a shared phone). Screens render the
 * cached rows instantly on revisit (with the router staleTimes in
 * next.config), then a background refresh replaces each store slice with
 * a paginated slim-column read when it is older than FRESH_MS or was
 * invalidated by a mutation. Own add/edit/sell results merge their
 * returned rows straight in; realtime item events patch the changed row
 * instead of refetching the catalog. Displayed quantities can be seconds
 * stale — selling still goes through the atomic sell RPCs, so a stale
 * display can never oversell.
 */
const FRESH_MS = 45_000;

type Slice = { items: Item[]; fetchedAt: number; complete: boolean };
const slices = new Map<string, Slice>();
const listeners = new Set<() => void>();
let refreshInFlight: Promise<void> | null = null;

const keyOf = (businessId: string, storeId: string) => `${businessId}:${storeId}`;
const notify = () => listeners.forEach((fn) => fn());

function sliceFor(businessId: string, storeId: string): Slice {
  const key = keyOf(businessId, storeId);
  let slice = slices.get(key);
  if (!slice) { slice = { items: [], fetchedAt: 0, complete: false }; slices.set(key, slice); }
  return slice;
}

/** Seed/merge server-rendered rows. Cache rows win when they are newer. */
export function seedCatalog(businessId: string, storeIds: string[], items: Item[]) {
  if (!businessId) return;
  for (const storeId of storeIds) {
    const slice = sliceFor(businessId, storeId);
    const mine = items.filter((i) => i.store_id === storeId);
    slice.items = mergeItemRows(mine, slice.items);
    if (!slice.complete) { slice.complete = true; slice.fetchedAt = Date.now(); }
  }
}

/** Merge rows a mutation returned (add/edit/copy) into their store slices. */
export function mergeCatalogRows(rows: Item[]) {
  if (!rows.length) return;
  const bySlice = new Map<string, Item[]>();
  for (const row of rows) {
    if (!row.business_id || !row.store_id) continue;
    const key = keyOf(row.business_id, row.store_id);
    bySlice.set(key, [...(bySlice.get(key) ?? []), row]);
  }
  for (const [key, mine] of bySlice) {
    const [businessId, storeId] = key.split(":");
    const slice = sliceFor(businessId, storeId);
    slice.items = mergeItemRows(slice.items, mine);
  }
  notify();
}

/** Patch one realtime row (items table payload; no stock_status column). */
export function patchCatalogRow(row: Record<string, unknown>, deletedId?: string) {
  const businessId = row.business_id as string | undefined;
  const storeId = row.store_id as string | undefined;
  if (deletedId) {
    let changed = false;
    for (const slice of slices.values()) {
      const next = slice.items.filter((i) => i.id !== deletedId);
      if (next.length !== slice.items.length) { slice.items = next; changed = true; }
    }
    if (changed) notify();
    return;
  }
  if (!businessId || !storeId || !row.id) return;
  const slice = slices.get(keyOf(businessId, storeId));
  if (!slice?.complete) return; // never build a partial slice from events
  slice.items = mergeItemRows(slice.items, [normalizeItem(row)]);
  notify();
}

/** Mark every slice stale: next catalog screen background-refreshes. */
export function invalidateCatalog() {
  for (const slice of slices.values()) slice.fetchedAt = 0;
}

function readSlices(businessId: string, storeIds: string[]): Item[] {
  const rows = storeIds.flatMap((storeId) => slices.get(keyOf(businessId, storeId))?.items ?? []);
  return rows.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

async function backgroundRefresh(businessId: string, storeIds: string[]) {
  if (isDemoMode || refreshInFlight || !storeIds.length) return;
  const stale = storeIds.some((storeId) => {
    const slice = slices.get(keyOf(businessId, storeId));
    return !slice?.complete || Date.now() - slice.fetchedAt > FRESH_MS;
  });
  if (!stale) return;
  refreshInFlight = (async () => {
    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const load = (columns: string) => fetchAllPages<Record<string, unknown>>((from, to) =>
        supabase.from("items_with_status").select(columns)
          .in("store_id", storeIds).order("name").order("id").range(from, to) as never);
      let { rows, error } = await load(ITEM_COLUMNS);
      if (error && missingColumn(error)) ({ rows, error } = await load(ITEM_COLUMNS_NO_ALT));
      if (error && missingColumn(error)) ({ rows, error } = await load(ITEM_COLUMNS_CORE));
      if (error) return; // keep showing the cached rows; next visit retries
      const items = rows.map(normalizeItem);
      for (const storeId of storeIds) {
        const slice = sliceFor(businessId, storeId);
        slice.items = items.filter((i) => i.store_id === storeId);
        slice.complete = true;
        slice.fetchedAt = Date.now();
      }
      notify();
    } catch {
      // Offline/background refresh failure: cached rows stay on screen.
    } finally {
      refreshInFlight = null;
    }
  })();
  await refreshInFlight;
}

/**
 * Catalog rows for a screen: server props seed the cache, merges/patches
 * and background refreshes update it live. Returns the rows plus a merge
 * function for mutation results.
 */
export function useCatalogItems(
  initialItems: Item[],
  businessId: string,
  storeIds: string[],
): [Item[], (rows: Item[]) => void] {
  const storeKey = storeIds.join(",");
  const [items, setItems] = useState<Item[]>(() => {
    if (businessId && storeIds.length) {
      seedCatalog(businessId, storeIds, initialItems);
      return readSlices(businessId, storeIds);
    }
    return initialItems;
  });
  const initialRef = useRef(initialItems);

  // Fresh server props (navigation, router.refresh, demo commit) merge in;
  // newer cached rows (just-saved, realtime-patched) are kept.
  useEffect(() => {
    if (initialRef.current === initialItems) return;
    initialRef.current = initialItems;
    if (!businessId || !storeIds.length) { setItems(initialItems); return; }
    seedCatalog(businessId, storeIds, initialItems);
    setItems(readSlices(businessId, storeIds));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialItems, businessId, storeKey]);

  useEffect(() => {
    if (!businessId || !storeIds.length) return;
    const onChange = () => setItems(readSlices(businessId, storeIds));
    listeners.add(onChange);
    void backgroundRefresh(businessId, storeIds);
    return () => { listeners.delete(onChange); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId, storeKey]);

  return [items, mergeCatalogRows];
}
