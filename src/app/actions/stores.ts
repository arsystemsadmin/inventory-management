"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { ownerProfile } from "@/lib/auth";
import { friendlyError, validationMessage } from "@/lib/errors";
import type { ActionResult, CatalogEntry, Item } from "@/lib/types";
import {
  catalogKeyOf, catalogKeysOf, fetchAllPages, ITEM_COLUMNS, ITEM_COLUMNS_CORE, ITEM_COLUMNS_NO_ALT,
  ITEM_COPY_COLUMNS, ITEM_COPY_COLUMNS_NO_ALT, missingColumn, newItemCode, normalizeItem,
  stripAltColumns, stripAltFields, stripOptionalColumns,
} from "@/lib/catalog";
import { normalizeIdentity } from "@/lib/normalize";

import { storeSchema, storeToRow as toRow } from "@/lib/validation";
import { getTr } from "@/i18n/server";
import { logged } from "@/lib/error-log";

/** Another store in this business already uses this name (BIN-28: warn, never block). */
async function duplicateStoreName(
  supabase: Awaited<ReturnType<typeof createClient>>, name: string, exceptId: string,
): Promise<boolean> {
  const { data } = await supabase.from("stores").select("id, name").neq("id", exceptId);
  return (data ?? []).some((s) => normalizeIdentity(s.name) === normalizeIdentity(name));
}

async function createStoreImpl(input: unknown): Promise<ActionResult<string>> {
  const tr = await getTr();
  const owner = await ownerProfile();
  if (!owner) return { ok: false, error: tr("errors.OWNER_ONLY") };
  const parsed = storeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: validationMessage(parsed.error, tr) };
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
  const dup = await duplicateStoreName(supabase, parsed.data.name, data.id);
  return { ok: true, data: data.id, message: dup ? `${tr("toasts.storeCreated")} ${tr("toasts.duplicateStoreName")}` : tr("toasts.storeCreated") };
}

async function updateStoreImpl(storeId: string, input: unknown): Promise<ActionResult> {
  const tr = await getTr();
  if (!(await ownerProfile())) return { ok: false, error: tr("errors.OWNER_ONLY") };
  const parsed = storeSchema.safeParse(input);
  if (!parsed.success || !z.string().uuid().safeParse(storeId).success) {
    return { ok: false, error: (parsed.error ? validationMessage(parsed.error, tr) : undefined) ?? tr("errors.invalidStore") };
  }
  const supabase = await createClient();
  const { error } = await supabase.from("stores").update(toRow(parsed.data)).eq("id", storeId);
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidatePath("/stores", "layout");
  const dup = await duplicateStoreName(supabase, parsed.data.name, storeId);
  return { ok: true, message: dup ? `${tr("toasts.storeUpdated")} ${tr("toasts.duplicateStoreName")}` : tr("toasts.storeUpdated") };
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
  if (!(await ownerProfile())) return { ok: false, error: tr("errors.OWNER_ONLY") };
  const supabase = await createClient();
  const { error } = await supabase
    .from("stores").update({ inventory_locked_at: null, inventory_locked_by: null }).eq("id", storeId);
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidatePath("/stores", "layout");
  return { ok: true, message: tr("toasts.setupReopened") };
}

async function setStoreMembersImpl(storeId: string, profileIds: string[]): Promise<ActionResult> {
  const tr = await getTr();
  const owner = await ownerProfile();
  if (!owner) return { ok: false, error: tr("errors.OWNER_ONLY") };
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
const norm = normalizeIdentity;

/** Paginated slim read; never truncates at the 1,000-row cap (BIN-02). */
async function pagedItems<T extends Record<string, unknown>>(
  supabase: Supabase, columns: string,
  apply: (q: ReturnType<Supabase["from"]>) => unknown,
  includeArchived = false,
) {
  return fetchAllPages<T>((from, to) => {
    let q = supabase.from("items").select(columns);
    if (!includeArchived) q = q.eq("archived", false);
    q = q.order("name").order("id").range(from, to) as never;
    return apply(q as never) as never;
  });
}

/** Source rows by id, chunked so the request URL stays short. */
async function fetchItemsByIds(supabase: Supabase, ids: string[], includeArchived = false) {
  const rows: Record<string, unknown>[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const load = (columns: string) => {
      let q = supabase.from("items").select(columns).in("id", chunk);
      if (!includeArchived) q = q.eq("archived", false);
      return q;
    };
    let res = await load(ITEM_COPY_COLUMNS);
    if (res.error && missingColumn(res.error)) res = await load(ITEM_COPY_COLUMNS_NO_ALT) as never;
    if (res.error && missingColumn(res.error)) {
      res = await load(ITEM_COPY_COLUMNS_NO_ALT.replace(", tags, location, brand, catalog_id", "")) as never;
    }
    if (res.error) return { rows, error: res.error };
    rows.push(...((res.data ?? []) as unknown as Record<string, unknown>[]));
  }
  return { rows, error: null };
}

/**
 * Bring back an archived row in the target store instead of inserting a
 * second row for the same variation (REQ-3): same row, so sales history
 * and stock stay together. Shared fields sync from the source copy.
 * Barcode clash: only with newCode, else reported as a clash to choose on.
 */
async function restoreArchivedCopy(
  supabase: Supabase, archivedRow: Record<string, unknown>,
  source: Record<string, unknown>, quantity: number,
  opts: { newCode?: boolean; takenSkus: Set<string> },
): Promise<{ item: Item | null; clash: boolean; codeChanged: boolean; error: unknown }> {
  const shared: Record<string, unknown> = {};
  for (const k of ["name", "category", "price_cents", "cost_cents", "brand", "tags",
    "image_path", "alt_name", "alt_lang", "alt_source", "catalog_id"]) {
    if (k in source) shared[k] = source[k];
  }
  const fields: Record<string, unknown> = { ...shared, archived: false, quantity };
  let codeChanged = false;
  const sku = archivedRow.sku as string | null;
  if (sku && opts.takenSkus.has(norm(sku))) {
    if (!opts.newCode) return { item: null, clash: true, codeChanged, error: null };
    let code = newItemCode();
    while (opts.takenSkus.has(norm(code))) code = newItemCode();
    fields.sku = code;
    codeChanged = true;
  } else if (sku) {
    opts.takenSkus.add(norm(sku));
  }
  const insertCols = ITEM_COLUMNS.replace(", stock_status", "");
  let res = await supabase.from("items").update(fields)
    .eq("id", archivedRow.id as string).eq("archived", true).select(insertCols).maybeSingle();
  if (res.error && missingColumn(res.error)) {
    res = await supabase.from("items").update(stripAltFields(fields))
      .eq("id", archivedRow.id as string).eq("archived", true)
      .select(stripAltColumns(insertCols)).maybeSingle() as never;
  }
  if (res.error && missingColumn(res.error)) {
    const { catalog_id: _c, tags: _t, brand: _b, ...core } = stripAltFields(fields);
    void _c; void _t; void _b;
    res = await supabase.from("items").update(core)
      .eq("id", archivedRow.id as string).eq("archived", true)
      .select(stripOptionalColumns(insertCols)).maybeSingle() as never;
  }
  if (res.error) return { item: null, clash: false, codeChanged, error: res.error };
  return {
    item: res.data ? normalizeItem(res.data as unknown as Record<string, unknown>) : null,
    clash: false, codeChanged, error: null,
  };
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
  if (error && missingColumn(error)) ({ rows, error } = await load(ITEM_COLUMNS_NO_ALT));
  if (error && missingColumn(error)) ({ rows, error } = await load(ITEM_COLUMNS_CORE));
  if (error) return { ok: false, error: friendlyError(error as never, tr) };
  return { ok: true, data: rows.map((r) => normalizeItem(r) as unknown as Record<string, unknown>) };
}

const catalogKey = catalogKeyOf;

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
  // A failed catalog-id back-write skips only its own row (BIN-18).
  const failedCatalogIds = new Set<string>();
  for (const w of backWrites) {
    const { error } = await supabase.from("items").update({ catalog_id: w.catalog_id }).eq("id", w.id);
    if (error && !missingColumn(error)) failedCatalogIds.add(w.catalog_id);
  }
  const insertable = rows.filter((r) => !failedCatalogIds.has(r.catalog_id as string));
  let failed = rows.length - insertable.length;
  const insertCols = ITEM_COLUMNS.replace(", stock_status", "");
  const coreCols = insertCols.replace(", tags, location, brand, catalog_id", "");
  const stripCatalog = (r: Record<string, unknown>) => {
    const { catalog_id: _c, ...rest } = r; void _c; return rest;
  };
  const insertBatch = async (batch: Record<string, unknown>[]) => {
    let res = await supabase.from("items").insert(batch).select(insertCols);
    if (res.error && missingColumn(res.error)) {
      // Before migration 39: strip alt fields, keep everything else.
      res = await supabase.from("items").insert(batch.map(stripAltFields))
        .select(stripAltColumns(insertCols)) as never;
    }
    if (res.error && missingColumn(res.error)) {
      res = await supabase.from("items")
        .insert(batch.map((r) => stripCatalog(stripAltFields(r)))).select(coreCols) as never;
    }
    return res;
  };
  const res = await insertBatch(insertable);
  if (!res.error) {
    return {
      items: ((res.data ?? []) as unknown as Record<string, unknown>[]).map(normalizeItem),
      failed, error: null,
    };
  }
  // One bad row must not fail the whole batch (BIN-18): retry row by
  // row, insert what fits, and report the rest as skipped.
  const items: Item[] = [];
  let firstError: unknown = res.error;
  for (const row of insertable) {
    const one = await insertBatch([row]);
    if (one.error) { failed++; firstError = firstError ?? one.error; continue; }
    items.push(...((one.data ?? []) as unknown as Record<string, unknown>[]).map(normalizeItem));
  }
  if (!items.length && failed === rows.length && rows.length > 0) {
    // Nothing landed at all: surface the plain mapped error.
    const onlyDuplicates = (firstError as { code?: string })?.code === "23505";
    if (!onlyDuplicates) return { items, failed, error: firstError };
  }
  return { items, failed, error: null };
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
async function copyInventoryImpl(input: unknown): Promise<ActionResult<{ copied: number; skipped: number; items: Item[]; codeChanged?: string[] }>> {
  const tr = await getTr();
  const owner = await ownerProfile();
  if (!owner) return { ok: false, error: tr("errors.OWNER_ONLY") };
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
    pagedItems<Record<string, unknown>>(
      supabase, "id, name, size, color, sku, catalog_id, archived, quantity",
      (q) => (q as never as { eq: (c: string, v: unknown) => unknown }).eq("store_id", toStoreId), true)
      .then(async (r) => (r.error && missingColumn(r.error)
        ? pagedItems<Record<string, unknown>>(
          supabase, "id, name, size, color, sku, archived, quantity",
          (q) => (q as never as { eq: (c: string, v: unknown) => unknown }).eq("store_id", toStoreId), true)
        : r)),
  ]);
  if (sourceRes.error) return { ok: false, error: friendlyError(sourceRes.error, tr) };
  if (targetRes.error) return { ok: false, error: friendlyError(targetRes.error as never, tr) };
  const source = sourceRes.rows.filter((r) => r.store_id === fromStoreId);
  if (!source.length) return { ok: false, error: tr("errors.invalidSelection") };
  const liveTarget = targetRes.rows.filter((r) => !r.archived);
  const archivedTarget = targetRes.rows.filter((r) => r.archived);
  const taken = new Set(liveTarget.flatMap((r) => catalogKeysOf(r as never)));
  const takenSkus = new Set(liveTarget.map((r) => norm(r.sku as string)).filter(Boolean));
  const fresh: Record<string, unknown>[] = [];
  const restorePairs: { source: Record<string, unknown>; archived: Record<string, unknown> }[] = [];
  for (const r of source) {
    const keys = catalogKeysOf(r as never);
    if (keys.some((k) => taken.has(k))) continue;
    keys.forEach((k) => taken.add(k)); // within-batch dedupe
    const archived = archivedTarget.find((a) =>
      catalogKeysOf(a as never).some((k) => keys.includes(k)));
    if (archived) restorePairs.push({ source: r, archived });
    else fresh.push(r);
  }
  const skipped = source.length - fresh.length - restorePairs.length;
  const restoredItems: Item[] = [];
  const codeChanged: string[] = [];
  let restoreFailed = 0;
  for (const pair of restorePairs) {
    const r = await restoreArchivedCopy(supabase, pair.archived, pair.source,
      includeQuantities ? (pair.source.quantity as number) : 0,
      { newCode: true, takenSkus });
    if (r.item) {
      restoredItems.push(r.item);
      if (r.codeChanged) codeChanged.push(pair.source.name as string);
    } else restoreFailed++;
  }
  if (!fresh.length) {
    revalidateCatalog();
    return {
      ok: true,
      data: { copied: restoredItems.length, skipped: skipped + restoreFailed, items: restoredItems, codeChanged },
      message: restoredItems.length ? undefined : tr("stores.copySkipped", { count: skipped + restoreFailed }),
    };
  }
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
    // A code already used in the target store gets a fresh own code
    // (reported in codeChanged), never silently dropped or shared.
    let keepSku = sku && !takenSkus.has(norm(sku)) ? sku : null;
    if (sku && !keepSku) { keepSku = newItemCode(); codeChanged.push(r.name as string); }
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
  const { items, failed, error } = await insertCopies(supabase, rows, backWrites);
  if (error && !restoredItems.length) return { ok: false, error: friendlyError(error as never, tr) };
  revalidateCatalog();
  return {
    ok: true,
    data: {
      copied: items.length + restoredItems.length,
      skipped: skipped + failed + restoreFailed,
      items: [...restoredItems, ...items], codeChanged,
    },
  };
}

/**
 * The shop catalog for one store: variations other stores carry that this
 * store doesn't yet, plus removed variations (archived everywhere, or
 * archived here) so they can be brought back onto the same row (REQ-3).
 * One entry per variation. Slim columns, paginated.
 */
async function listCatalogImpl(storeId: string): Promise<ActionResult<CatalogEntry[]>> {
  const tr = await getTr();
  if (!z.string().uuid().safeParse(storeId).success) return { ok: false, error: tr("errors.invalidStore") };
  const supabase = await createClient();
  const cols = "id, store_id, name, size, color, price_cents, image_path, catalog_id, archived, quantity, sku, alt_name";
  const load = (columns: string) => pagedItems<Record<string, unknown>>(
    supabase, columns, (q) => q, true);
  const [itemsRes, storesRes] = await Promise.all([
    load(cols).then(async (r) => {
      if (r.error && missingColumn(r.error)) {
        r = await load(cols.replace(", alt_name", ""));
      }
      if (r.error && missingColumn(r.error)) {
        r = await load("id, store_id, name, size, color, price_cents, image_path, archived, quantity, sku");
      }
      return r;
    }),
    supabase.from("stores").select("id, name"),
  ]);
  if (itemsRes.error) return { ok: false, error: friendlyError(itemsRes.error as never, tr) };
  if (storesRes.error) return { ok: false, error: friendlyError(storesRes.error, tr) };
  const storeName = new Map((storesRes.data ?? []).map((x) => [x.id, x.name]));
  const rows = itemsRes.rows;
  const liveMine = rows.filter((r) => r.store_id === storeId && !r.archived);
  const mine = new Set(liveMine.flatMap((r) => catalogKeysOf(r as never)));
  const takenSkus = new Set(liveMine.map((r) => norm(r.sku as string)).filter(Boolean));
  const archivedMine = rows.filter((r) => r.store_id === storeId && r.archived);
  type Group = { live: Record<string, unknown>[]; archived: Record<string, unknown>[] };
  const groups = new Map<string, Group>();
  for (const r of rows) {
    const keys = catalogKeysOf(r as never);
    // Group by catalog identity; fall back to name+size+color key.
    const k = keys.find((key) => groups.has(key)) ?? catalogKey(r as never);
    let g = groups.get(k);
    if (!g) { g = { live: [], archived: [] }; groups.set(k, g); }
    (r.archived ? g.archived : g.live).push(r);
    for (const key of keys) if (!groups.has(key)) groups.set(key, g);
  }
  const seen = new Set<Group>();
  const entries: CatalogEntry[] = [];
  for (const g of groups.values()) {
    if (seen.has(g)) continue;
    seen.add(g);
    const all = [...g.live, ...g.archived];
    if (all.some((r) => r.store_id === storeId && !r.archived)) continue;
    if (all.some((r) => catalogKeysOf(r as never).some((k) => mine.has(k))
      && r.store_id !== storeId && !r.archived)) {
      // Live copy elsewhere but a same-identity live row already here
      // under a different catalog link: already carried, skip.
      if (g.live.some((r) => r.store_id !== storeId)) {
        const carriedHere = liveMine.some((m) =>
          catalogKeysOf(m as never).some((k) => all.some((r) =>
            catalogKeysOf(r as never).includes(k))));
        if (carriedHere) continue;
      }
    }
    const liveElsewhere = g.live.filter((r) => r.store_id !== storeId);
    const myArchived = archivedMine.find((a) =>
      catalogKeysOf(a as never).some((k) => all.some((r) => catalogKeysOf(r as never).includes(k))));
    const source = liveElsewhere[0] ?? myArchived ?? g.archived[0];
    if (!source) continue;
    const removed = liveElsewhere.length === 0;
    const clashSku = (myArchived?.sku as string | null) ?? (removed ? null : (source.sku as string | null));
    entries.push({
      sourceItemId: source.id as string,
      catalog_id: (source.catalog_id as string | null) ?? null,
      name: source.name as string, size: (source.size as string | null) ?? null,
      color: (source.color as string | null) ?? null,
      price_cents: source.price_cents as number,
      image_path: (source.image_path as string | null) ?? null,
      carriedBy: [...new Set(liveElsewhere.map((r) => storeName.get(r.store_id as string) ?? "").filter(Boolean))],
      alt_name: "alt_name" in source ? (source.alt_name as string | null) : undefined,
      removed: removed || undefined,
      archivedItemId: myArchived?.id as string | undefined,
      frozenQuantity: myArchived ? (myArchived.quantity as number) : undefined,
      barcodeClash: !!(clashSku && takenSkus.has(norm(clashSku))) || undefined,
    });
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return { ok: true, data: entries };
}

/**
 * Adds catalog variations into a store, each with its own starting
 * quantity. When this store has an archived copy, that same row is
 * brought back (history/stock/barcode stay one row, shared fields sync
 * from the live copy, quantity is the confirmed one). A barcode clash
 * is never silently dropped: the entry is reported in `clashes` unless
 * the caller chose a new code. New rows link via catalog_id.
 */
async function addFromCatalogImpl(input: unknown): Promise<ActionResult<{
  added: number; skipped: number; items: Item[]; clashes?: string[]; codeChanged?: string[];
}>> {
  const tr = await getTr();
  const owner = await ownerProfile();
  if (!owner) return { ok: false, error: tr("errors.OWNER_ONLY") };
  const parsed = z.object({
    toStoreId: z.string().uuid(),
    entries: z.array(z.object({
      sourceItemId: z.string().uuid(),
      quantity: z.coerce.number().int().min(0).max(100000),
      newCode: z.boolean().optional(),
    })).min(1).max(500),
  }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("errors.invalidSelection") };
  const { toStoreId, entries } = parsed.data;
  const supabase = await createClient();
  const [sourceRes, targetRes] = await Promise.all([
    fetchItemsByIds(supabase, [...new Set(entries.map((e) => e.sourceItemId))], true),
    pagedItems<Record<string, unknown>>(supabase,
      "id, name, size, color, sku, catalog_id, archived, quantity",
      (q) => (q as never as { eq: (c: string, v: unknown) => unknown }).eq("store_id", toStoreId), true)
      .then(async (r) => (r.error && missingColumn(r.error)
        ? pagedItems<Record<string, unknown>>(supabase, "id, name, size, color, sku, archived, quantity",
          (q) => (q as never as { eq: (c: string, v: unknown) => unknown }).eq("store_id", toStoreId), true)
        : r)),
  ]);
  if (sourceRes.error) return { ok: false, error: friendlyError(sourceRes.error, tr) };
  if (targetRes.error) return { ok: false, error: friendlyError(targetRes.error as never, tr) };
  const source = sourceRes.rows;
  if (!source.length) return { ok: false, error: tr("errors.invalidSelection") };
  const entryById = new Map(entries.map((e) => [e.sourceItemId, e]));
  const liveTarget = targetRes.rows.filter((r) => !r.archived);
  const archivedTarget = targetRes.rows.filter((r) => r.archived);
  const mine = new Set(liveTarget.flatMap((r) => catalogKeysOf(r as never)));
  const takenSkus = new Set(liveTarget.map((r) => norm(r.sku as string)).filter(Boolean));
  const fresh: Record<string, unknown>[] = [];
  const restorePairs: { source: Record<string, unknown>; archived: Record<string, unknown> }[] = [];
  const clashes: string[] = [];
  const codeChanged: string[] = [];
  let skipped = 0;
  for (const r of source) {
    const entry = entryById.get(r.id as string);
    const keys = catalogKeysOf(r as never);
    if (r.store_id === toStoreId && !r.archived) { skipped++; continue; }
    if (keys.some((k) => mine.has(k))) { skipped++; continue; }
    const archived = r.store_id === toStoreId && r.archived
      ? r
      : archivedTarget.find((a) => catalogKeysOf(a as never).some((k) => keys.includes(k)));
    keys.forEach((k) => mine.add(k)); // within-batch dedupe
    if (archived) { restorePairs.push({ source: r, archived }); continue; }
    const sku = r.sku as string | null;
    if (sku && takenSkus.has(norm(sku)) && !entry?.newCode) {
      clashes.push(r.name as string);
      continue;
    }
    fresh.push(r);
  }
  skipped += entries.length - source.length;
  const restoredItems: Item[] = [];
  let restoreFailed = 0;
  for (const pair of restorePairs) {
    const entry = entryById.get(pair.source.id as string);
    const r = await restoreArchivedCopy(supabase, pair.archived, pair.source,
      entry?.quantity ?? (pair.archived.quantity as number) ?? 0,
      { newCode: entry?.newCode, takenSkus });
    if (r.clash) { clashes.push(pair.source.name as string); continue; }
    if (r.item) {
      restoredItems.push(r.item);
      if (r.codeChanged) codeChanged.push(pair.source.name as string);
    } else restoreFailed++;
  }
  if (!fresh.length) {
    revalidateCatalog();
    return {
      ok: true,
      data: {
        added: restoredItems.length, skipped: skipped + restoreFailed,
        items: restoredItems, clashes, codeChanged,
      },
    };
  }
  const backWrites: { id: string; catalog_id: string }[] = [];
  const rows = fresh.map((r) => {
    const rest = { ...r };
    delete rest.id;
    if ("catalog_id" in rest && !rest.catalog_id) {
      rest.catalog_id = crypto.randomUUID();
      backWrites.push({ id: r.id as string, catalog_id: rest.catalog_id as string });
    }
    const entry = entryById.get(r.id as string);
    const sku = rest.sku as string | null;
    let keepSku = sku && !takenSkus.has(norm(sku)) ? sku : null;
    if (sku && !keepSku && entry?.newCode) {
      keepSku = newItemCode();
      codeChanged.push(r.name as string);
    }
    if (keepSku) takenSkus.add(norm(keepSku));
    return {
      ...rest, business_id: owner.business_id, store_id: toStoreId,
      quantity: entry?.quantity ?? 0,
      sku: keepSku,
      archived: false,
    };
  });
  const { items, failed, error } = await insertCopies(supabase, rows, backWrites);
  if (error && !restoredItems.length) return { ok: false, error: friendlyError(error as never, tr) };
  revalidateCatalog();
  return {
    ok: true,
    data: {
      added: items.length + restoredItems.length,
      skipped: skipped + failed + restoreFailed,
      items: [...restoredItems, ...items], clashes, codeChanged,
    },
  };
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
