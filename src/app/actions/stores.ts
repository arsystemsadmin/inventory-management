"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireOwner } from "@/lib/auth";
import { friendlyError } from "@/lib/errors";
import type { ActionResult, CatalogEntry, Item } from "@/lib/types";
import {
  fetchAllPages, ITEM_COLUMNS, ITEM_COLUMNS_CORE, ITEM_COPY_COLUMNS, missingColumn, normalizeItem,
} from "@/lib/catalog";

import { storeSchema, storeToRow as toRow } from "@/lib/validation";
import { getTr } from "@/i18n/server";
import { logged } from "@/lib/error-log";

async function createStoreImpl(input: unknown): Promise<ActionResult<string>> {
  const tr = await getTr();
  const owner = await requireOwner();
  const parsed = storeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: tr(parsed.error.issues[0].message) };
  const supabase = await createClient();
  // New stores are the same kind as the business's first store; the business
  // setting is only the fallback (no stores yet, or before migration 28).
  let { data: first } = await supabase.from("stores").select("id, store_type").order("created_at").limit(1).maybeSingle();
  if (!first) ({ data: first } = await supabase.from("stores").select("id").order("created_at").limit(1).maybeSingle() as never);
  const { data: biz } = first ? { data: null } : await supabase.from("businesses").select("id, store_type").single();
  const storeType = (first as { store_type?: string } | null)?.store_type ?? (biz as { store_type?: string } | null)?.store_type;
  const row: Record<string, unknown> = { ...toRow(parsed.data), business_id: owner.business_id };
  let res = await supabase.from("stores").insert(storeType ? { ...row, store_type: storeType } : row).select("id").single();
  // Before migration 28 stores have no type column.
  if (res.error && storeType && (res.error.code === "PGRST204" || res.error.code === "42703")) {
    res = await supabase.from("stores").insert(row).select("id").single();
  }
  const { data, error } = res;
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidatePath("/", "layout");
  return { ok: true, data: data.id, message: tr("toasts.storeCreated") };
}

async function updateStoreImpl(storeId: string, input: unknown): Promise<ActionResult> {
  const tr = await getTr();
  await requireOwner();
  const parsed = storeSchema.safeParse(input);
  if (!parsed.success || !z.string().uuid().safeParse(storeId).success) {
    return { ok: false, error: (parsed.error ? tr(parsed.error.issues[0].message) : undefined) ?? tr("errors.invalidStore") };
  }
  const supabase = await createClient();
  const { error } = await supabase.from("stores").update(toRow(parsed.data)).eq("id", storeId);
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidatePath("/stores", "layout");
  return { ok: true, message: tr("toasts.storeUpdated") };
}

async function finishSetupImpl(storeId: string): Promise<ActionResult> {
  const tr = await getTr();
  if (!z.string().uuid().safeParse(storeId).success) return { ok: false, error: tr("errors.invalidStore") };
  const supabase = await createClient();
  const { error } = await supabase.rpc("finish_store_setup", { p_store_id: storeId });
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidatePath("/stores", "layout");
  return { ok: true, message: tr("toasts.setupFinished") };
}

async function reopenSetupImpl(storeId: string): Promise<ActionResult> {
  const tr = await getTr();
  await requireOwner();
  const supabase = await createClient();
  const { error } = await supabase
    .from("stores").update({ inventory_locked_at: null, inventory_locked_by: null }).eq("id", storeId);
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidatePath("/stores", "layout");
  return { ok: true, message: tr("toasts.setupReopened") };
}

async function setStoreMembersImpl(storeId: string, profileIds: string[]): Promise<ActionResult> {
  const tr = await getTr();
  const owner = await requireOwner();
  const parsed = z.object({ storeId: z.string().uuid(), ids: z.array(z.string().uuid()).max(500) })
    .safeParse({ storeId, ids: profileIds });
  if (!parsed.success) return { ok: false, error: tr("errors.invalidSelection") };
  const supabase = await createClient();
  const { data: current } = await supabase.from("store_members").select("profile_id").eq("store_id", storeId);
  const have = new Set((current ?? []).map((r) => r.profile_id));
  const want = new Set(parsed.data.ids);
  const toAdd = [...want].filter((id) => !have.has(id));
  const toRemove = [...have].filter((id) => !want.has(id));
  if (toRemove.length) {
    const { error } = await supabase.from("store_members").delete().eq("store_id", storeId).in("profile_id", toRemove);
    if (error) return { ok: false, error: friendlyError(error, tr) };
  }
  if (toAdd.length) {
    const { error } = await supabase.from("store_members")
      .insert(toAdd.map((profile_id) => ({ store_id: storeId, profile_id, business_id: owner.business_id })));
    if (error) return { ok: false, error: friendlyError(error, tr) };
  }
  revalidatePath("/stores", "layout");
  revalidatePath("/employees");
  return { ok: true, message: tr("toasts.staffUpdated") };
}

/** Stores the signed-in user can see, for the copy-inventory picker. */
async function listStoresImpl(): Promise<ActionResult<{ id: string; name: string }[]>> {
  const tr = await getTr();
  const supabase = await createClient();
  const { data, error } = await supabase.from("stores").select("id, name").order("created_at");
  if (error) return { ok: false, error: friendlyError(error, tr) };
  return { ok: true, data: data ?? [] };
}

type Supabase = Awaited<ReturnType<typeof createClient>>;
const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();

/** Paginated slim read; never truncates at the 1,000-row cap (BIN-02). */
async function pagedItems<T extends Record<string, unknown>>(
  supabase: Supabase, columns: string,
  apply: (q: ReturnType<Supabase["from"]>) => unknown,
) {
  return fetchAllPages<T>((from, to) => {
    const q = supabase.from("items").select(columns).eq("archived", false)
      .order("name").order("id").range(from, to);
    return apply(q as never) as never;
  });
}

/** Source rows by id, chunked so the request URL stays short. */
async function fetchItemsByIds(supabase: Supabase, ids: string[]) {
  const rows: Record<string, unknown>[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    let res = await supabase.from("items").select(ITEM_COPY_COLUMNS)
      .eq("archived", false).in("id", chunk);
    if (res.error && missingColumn(res.error)) {
      res = await supabase.from("items")
        .select(ITEM_COPY_COLUMNS.replace(", tags, location, brand, catalog_id", ""))
        .eq("archived", false).in("id", chunk) as never;
    }
    if (res.error) return { rows, error: res.error };
    rows.push(...((res.data ?? []) as unknown as Record<string, unknown>[]));
  }
  return { rows, error: null };
}

/** Items of one store, for the copy-inventory picker. RLS scopes the read. */
async function listStoreItemsImpl(storeId: string): Promise<ActionResult<Record<string, unknown>[]>> {
  const tr = await getTr();
  if (!z.string().uuid().safeParse(storeId).success) return { ok: false, error: tr("errors.invalidStore") };
  const supabase = await createClient();
  const load = (columns: string) => fetchAllPages<Record<string, unknown>>((from, to) =>
    supabase.from("items_with_status").select(columns)
      .eq("store_id", storeId).eq("archived", false)
      .order("name").order("id").range(from, to) as never);
  let { rows, error } = await load(ITEM_COLUMNS);
  if (error && missingColumn(error)) ({ rows, error } = await load(ITEM_COLUMNS_CORE));
  if (error) return { ok: false, error: friendlyError(error as never, tr) };
  return { ok: true, data: rows.map((r) => normalizeItem(r) as unknown as Record<string, unknown>) };
}

const catalogKey = (r: { name: string; size?: string | null; color?: string | null; catalog_id?: string | null }) =>
  r.catalog_id ?? [r.name, r.size ?? "", r.color ?? ""].map((v) => v.trim().toLowerCase()).join("|");

/**
 * Insert copied rows and return them (slim) so callers merge them into
 * catalog state instead of refetching (BIN-04). Catalog ids minted for
 * pre-backfill source rows are written back first and awaited, so a copy
 * never points at a catalog_id its source does not carry.
 */
async function insertCopies(
  supabase: Supabase, rows: Record<string, unknown>[],
  backWrites: { id: string; catalog_id: string }[],
) {
  for (const w of backWrites) {
    const { error } = await supabase.from("items").update({ catalog_id: w.catalog_id }).eq("id", w.id);
    if (error && !missingColumn(error)) return { items: [] as Item[], error };
  }
  const insertCols = ITEM_COLUMNS.replace(", stock_status", "");
  let res = await supabase.from("items").insert(rows).select(insertCols);
  if (res.error && missingColumn(res.error)) {
    res = await supabase.from("items")
      .insert(rows.map((r) => { const { catalog_id: _c, ...rest } = r; void _c; return rest; }))
      .select(insertCols.replace(", tags, location, brand, catalog_id", ""));
  }
  if (res.error) return { items: [] as Item[], error: res.error };
  return {
    items: ((res.data ?? []) as unknown as Record<string, unknown>[]).map(normalizeItem),
    error: null,
  };
}

function revalidateCatalog() {
  revalidatePath("/inventory");
  revalidatePath("/inventory/setup");
  revalidatePath("/sell");
  revalidatePath("/stores", "layout");
  revalidatePath("/dashboard");
}

/**
 * Copies selected items from one store into another (the shop's main
 * inventory into a new store). Prices, photos and details come along;
 * quantities start at 0 unless includeQuantities. Items already in the
 * target store (same name + size + color) are skipped, never duplicated.
 * Target checks read slim columns paginated; source rows are fetched by
 * id in chunks — nothing truncates past 1,000 rows (BIN-02).
 */
async function copyInventoryImpl(input: unknown): Promise<ActionResult<{ copied: number; skipped: number; items: Item[] }>> {
  const tr = await getTr();
  const owner = await requireOwner();
  const parsed = z.object({
    fromStoreId: z.string().uuid(),
    toStoreId: z.string().uuid(),
    itemIds: z.array(z.string().uuid()).min(1).max(2000),
    includeQuantities: z.boolean().default(false),
  }).safeParse(input);
  if (!parsed.success || parsed.data.fromStoreId === parsed.data.toStoreId) {
    return { ok: false, error: tr("errors.invalidSelection") };
  }
  const { fromStoreId, toStoreId, itemIds, includeQuantities } = parsed.data;
  const supabase = await createClient();
  const [sourceRes, targetRes] = await Promise.all([
    fetchItemsByIds(supabase, [...new Set(itemIds)]),
    pagedItems<{ name: string; size: string | null; color: string | null; sku: string | null }>(
      supabase, "name, size, color, sku",
      (q) => (q as never as { eq: (c: string, v: unknown) => unknown }).eq("store_id", toStoreId)),
  ]);
  if (sourceRes.error) return { ok: false, error: friendlyError(sourceRes.error, tr) };
  if (targetRes.error) return { ok: false, error: friendlyError(targetRes.error as never, tr) };
  const source = sourceRes.rows.filter((r) => r.store_id === fromStoreId);
  if (!source.length) return { ok: false, error: tr("errors.invalidSelection") };
  const keyOf = (r: { name: string; size?: string | null; color?: string | null }) =>
    [norm(r.name), norm(r.size), norm(r.color)].join("|");
  const taken = new Set(targetRes.rows.map(keyOf));
  const takenSkus = new Set(targetRes.rows.map((r) => norm(r.sku)).filter(Boolean));
  const fresh: Record<string, unknown>[] = [];
  for (const r of source) {
    const k = keyOf(r as never);
    if (taken.has(k)) continue;
    taken.add(k); // within-batch dedupe: same variation twice copies once
    fresh.push(r);
  }
  const skipped = source.length - fresh.length;
  if (!fresh.length) return { ok: true, data: { copied: 0, skipped, items: [] }, message: tr("stores.copySkipped", { count: skipped }) };
  const backWrites: { id: string; catalog_id: string }[] = [];
  const rows = fresh.map((r) => {
    const rest = { ...r };
    // Link the copy to its source in the catalog (migration 34). Rows from
    // before the backfill get a fresh id, written back to the source too.
    if ("catalog_id" in rest && !rest.catalog_id) {
      rest.catalog_id = crypto.randomUUID();
      backWrites.push({ id: r.id as string, catalog_id: rest.catalog_id as string });
    }
    delete rest.id;
    const sku = rest.sku as string | null;
    // A code already used in the target store (or by an earlier row in
    // this batch) would clash; leave it blank.
    const keepSku = sku && !takenSkus.has(norm(sku)) ? sku : null;
    if (keepSku) takenSkus.add(norm(keepSku));
    return {
      ...rest,
      business_id: owner.business_id,
      store_id: toStoreId,
      quantity: includeQuantities ? (r.quantity as number) : 0,
      sku: keepSku,
      archived: false,
    };
  });
  const { items, error } = await insertCopies(supabase, rows, backWrites);
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidateCatalog();
  return { ok: true, data: { copied: rows.length, skipped, items } };
}

/**
 * The shop catalog for one store: variations other stores carry that this
 * store doesn't yet. One entry per variation, however many stores carry it.
 * Slim columns, paginated — a Hebrew product past row 1,000 still lists.
 */
async function listCatalogImpl(storeId: string): Promise<ActionResult<CatalogEntry[]>> {
  const tr = await getTr();
  if (!z.string().uuid().safeParse(storeId).success) return { ok: false, error: tr("errors.invalidStore") };
  const supabase = await createClient();
  const load = (columns: string) => pagedItems<Record<string, unknown>>(
    supabase, columns, (q) => (q as never as { eq: (c: string, v: unknown) => unknown }).eq("archived", false));
  const [itemsRes, { data: stores }] = await Promise.all([
    load("id, store_id, name, size, color, price_cents, image_path, catalog_id")
      .then(async (r) => (r.error && missingColumn(r.error)
        ? load("id, store_id, name, size, color, price_cents, image_path") : r)),
    supabase.from("stores").select("id, name"),
  ]);
  if (itemsRes.error) return { ok: false, error: friendlyError(itemsRes.error as never, tr) };
  const storeName = new Map((stores ?? []).map((x) => [x.id, x.name]));
  const rows = itemsRes.rows;
  const mine = new Set(rows.filter((r) => r.store_id === storeId)
    .map((r) => catalogKey(r as never)));
  const byKey = new Map<string, CatalogEntry>();
  for (const r of rows) {
    const k = catalogKey(r as never);
    if (mine.has(k)) continue;
    const carried = storeName.get(r.store_id as string) ?? "";
    const entry = byKey.get(k);
    if (entry) { if (carried && !entry.carriedBy.includes(carried)) entry.carriedBy.push(carried); continue; }
    byKey.set(k, {
      sourceItemId: r.id as string,
      catalog_id: (r.catalog_id as string | null) ?? null,
      name: r.name as string, size: (r.size as string | null) ?? null,
      color: (r.color as string | null) ?? null,
      price_cents: r.price_cents as number,
      image_path: (r.image_path as string | null) ?? null,
      carriedBy: carried ? [carried] : [],
    });
  }
  return { ok: true, data: [...byKey.values()] };
}

/**
 * Adds catalog variations into a store, each with its own starting
 * quantity. The new rows link back via catalog_id, so later product edits
 * propagate; quantities and sales stay per store. Within-batch duplicates
 * and barcode clashes are deduped/skipped per row, never fail the batch.
 */
async function addFromCatalogImpl(input: unknown): Promise<ActionResult<{ added: number; skipped: number; items: Item[] }>> {
  const tr = await getTr();
  const owner = await requireOwner();
  const parsed = z.object({
    toStoreId: z.string().uuid(),
    entries: z.array(z.object({
      sourceItemId: z.string().uuid(),
      quantity: z.coerce.number().int().min(0).max(100000),
    })).min(1).max(500),
  }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("errors.invalidSelection") };
  const { toStoreId, entries } = parsed.data;
  const supabase = await createClient();
  const [sourceRes, targetRes] = await Promise.all([
    fetchItemsByIds(supabase, [...new Set(entries.map((e) => e.sourceItemId))]),
    pagedItems<Record<string, unknown>>(supabase, "name, size, color, sku, catalog_id",
      (q) => (q as never as { eq: (c: string, v: unknown) => unknown }).eq("store_id", toStoreId))
      .then(async (r) => (r.error && missingColumn(r.error)
        ? pagedItems<Record<string, unknown>>(supabase, "name, size, color, sku",
          (q) => (q as never as { eq: (c: string, v: unknown) => unknown }).eq("store_id", toStoreId))
        : r)),
  ]);
  if (sourceRes.error) return { ok: false, error: friendlyError(sourceRes.error, tr) };
  if (targetRes.error) return { ok: false, error: friendlyError(targetRes.error as never, tr) };
  const source = sourceRes.rows;
  if (!source.length) return { ok: false, error: tr("errors.invalidSelection") };
  const qtyById = new Map(entries.map((e) => [e.sourceItemId, e.quantity]));
  const mine = new Set(targetRes.rows.map((r) => catalogKey(r as never)));
  const takenSkus = new Set(targetRes.rows.map((r) => norm(r.sku as string)).filter(Boolean));
  const fresh: Record<string, unknown>[] = [];
  for (const r of source) {
    if (r.store_id === toStoreId) continue;
    const k = catalogKey(r as never);
    if (mine.has(k)) continue;
    mine.add(k); // within-batch dedupe
    fresh.push(r);
  }
  const skipped = entries.length - fresh.length;
  if (!fresh.length) return { ok: true, data: { added: 0, skipped, items: [] } };
  const backWrites: { id: string; catalog_id: string }[] = [];
  const rows = fresh.map((r) => {
    const rest = { ...r };
    delete rest.id;
    if ("catalog_id" in rest && !rest.catalog_id) {
      rest.catalog_id = crypto.randomUUID();
      backWrites.push({ id: r.id as string, catalog_id: rest.catalog_id as string });
    }
    const sku = rest.sku as string | null;
    const keepSku = sku && !takenSkus.has(norm(sku)) ? sku : null;
    if (keepSku) takenSkus.add(norm(keepSku));
    return {
      ...rest, business_id: owner.business_id, store_id: toStoreId,
      quantity: qtyById.get(r.id as string) ?? 0,
      sku: keepSku,
      archived: false,
    };
  });
  const { items, error } = await insertCopies(supabase, rows, backWrites);
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidateCatalog();
  return { ok: true, data: { added: rows.length, skipped, items } };
}

// Failures are recorded in the developer error log (see src/lib/error-log.ts).
export const createStore = logged("createStore", createStoreImpl);
export const updateStore = logged("updateStore", updateStoreImpl);
export const finishSetup = logged("finishSetup", finishSetupImpl);
export const reopenSetup = logged("reopenSetup", reopenSetupImpl);
export const setStoreMembers = logged("setStoreMembers", setStoreMembersImpl);
export const listStores = logged("listStores", listStoresImpl);
export const listStoreItems = logged("listStoreItems", listStoreItemsImpl);
export const copyInventory = logged("copyInventory", copyInventoryImpl);
export const listCatalog = logged("listCatalog", listCatalogImpl);
export const addFromCatalog = logged("addFromCatalog", addFromCatalogImpl);
