"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/auth";
import { friendlyError, validationMessage } from "@/lib/errors";
import type { ActionResult, AddVariationsResult, CartLineInput, CartResult, CreateCardResult, CreateItemsBatchResult, Item, PaymentInput, PieceResult, RemovePreview, RemoveResult, RemoveScope, SellResult, StoreOutcome } from "@/lib/types";
import {
  dedupeCreateRows, fetchAllPages, ilikeExact, ilikeNamePattern, ITEM_COLUMNS, missingColumn, newItemCode,
  normalizeItem, stripAltColumns, stripAltFields, stripOptionalColumns, variantKeyOf,
} from "@/lib/catalog";
import { altFields } from "@/lib/alt-name";
import { normalizeIdentity } from "@/lib/normalize";
import { variantLabel } from "@/lib/format";
import { clashMessage, findEditClash, normIdentity, renameTargets, type ClashRow, type EditTarget } from "@/lib/rename-clash";
import { pieceWord, storedCategory } from "@/lib/tags";

import { cartSchema, itemFields, newItemSchema, newPieceSchema, proofPath as proofSchema, newItemsSchema, paymentSchema, qty, STORAGE_IMAGE_PATH, uuid } from "@/lib/validation";
import { getLang, getTr } from "@/i18n/server";
import { logged } from "@/lib/error-log";
import { createAdminClient } from "@/lib/supabase/admin";
import { autoIssueReceipt } from "@/lib/receipts/issue";
import { toReceiptInfo } from "@/lib/receipts/types";

/** Issues the receipt when the business has auto-issue on. Never fails the sale. */
async function receiptFor(saleRef: string) {
  try {
    const profile = await getCurrentProfile();
    if (!profile) return null;
    const row = await autoIssueReceipt(await createAdminClient(), profile.business_id, saleRef, profile.id);
    return row ? toReceiptInfo(row) : null;
  } catch {
    return null;
  }
}

const badImage = (p: string | null | undefined) => !!p && !STORAGE_IMAGE_PATH.test(p);

/**
 * A maker's barcode belongs to one variation per store: scanning the same
 * code onto a second item would make every later scan ambiguous. Returns
 * the item already carrying the code in that store, if any.
 */
async function skuTaken(
  supabase: Awaited<ReturnType<typeof createClient>>, storeId: string, sku: string, exceptId?: string,
): Promise<{ row: { id: string; name: string; sku: string | null } | null; error: unknown }> {
  const { data, error } = await supabase.from("items").select("id, name, sku")
    .eq("store_id", storeId).eq("archived", false)
    .ilike("sku", sku.replace(/[%_\\]/g, "\\$&"));
  if (error) return { row: null, error };
  const row = (data ?? []).find((r) => r.id !== exceptId && (r.sku ?? "").trim().toLowerCase() === sku.trim().toLowerCase()) ?? null;
  return { row, error: null };
}

type Supabase = Awaited<ReturnType<typeof createClient>>;
type ItemRow = ClashRow & { sku?: string | null; quantity?: number; alt_name?: string | null };
const CLASH_COLS = "id, store_id, name, size, color, archived, catalog_id, quantity";
const CLASH_COLS_CORE = "id, store_id, name, size, color, archived";

/**
 * Non-archived rows with the given product names in the given stores,
 * slim columns, paginated (BIN-02/13). Rename pre-flight only ever needs
 * rows carrying the current or target name — never a whole-store scan,
 * which also truncated past 1,000 rows and missed clashes.
 */
async function fetchRowsByNames(
  supabase: Supabase, storeIds: string[], names: string[], includeArchived = false,
) {
  const stores = [...new Set(storeIds)];
  const uniqueNames = [...new Map(names.map((n) => [normalizeIdentity(n), n.trim()])).values()].filter(Boolean);
  const load = (columns: string) => Promise.all(uniqueNames.map((name) =>
    fetchAllPages<ItemRow>((from, to) => {
      let q = supabase.from("items").select(columns)
        .in("store_id", stores).ilike("name", ilikeNamePattern(name));
      if (!includeArchived) q = q.eq("archived", false);
      return q.order("name").order("id").range(from, to) as never;
    })));
  let pages = await load(`${CLASH_COLS}, alt_name`);
  if (pages.some((p) => p.error && missingColumn(p.error))) pages = await load(CLASH_COLS);
  if (pages.some((p) => p.error && missingColumn(p.error))) pages = await load(CLASH_COLS_CORE);
  const error = pages.find((p) => p.error)?.error ?? null;
  const wanted = new Set(uniqueNames.map(normalizeIdentity));
  const byId = new Map(pages.flatMap((p) => p.rows)
    .filter((r) => wanted.has(normalizeIdentity(r.name))).map((r) => [r.id, r]));
  return { rows: [...byId.values()], error };
}

/**
 * Catalog copies of the given rows (other stores), by catalog_id.
 * Archived copies included: shared fields (name, price, photo, alt name)
 * must reach them too, or a restore brings back stale values (REQ-3).
 */
async function fetchCatalogCopies(supabase: Supabase, rows: ItemRow[]) {
  const catalogIds = [...new Set(rows.map((r) => r.catalog_id).filter(Boolean))] as string[];
  if (!catalogIds.length) return { rows: [] as ItemRow[], error: null as unknown };
  const { rows: copies, error } = await fetchAllPages<ItemRow>((from, to) =>
    supabase.from("items").select(CLASH_COLS)
      .in("catalog_id", catalogIds)
      .order("name").order("id").range(from, to) as never);
  // Before migration 34 there is no catalog_id column and nothing to copy to.
  if (error && missingColumn(error)) return { rows: [] as ItemRow[], error: null as unknown };
  const own = new Set(rows.map((r) => r.id));
  return { rows: copies.filter((r) => !own.has(r.id)), error: error as unknown };
}

/**
 * One item row, slim columns. alt_name is selected when migration 39
 * has run; its absence (undefined on the row) is how callers know the
 * other-language name feature is not available yet.
 */
async function fetchItemRow(supabase: Supabase, id: string) {
  const cols = "id, store_id, name, size, color, archived, catalog_id, quantity, sku, alt_name";
  let res = await supabase.from("items").select(cols).eq("id", id).maybeSingle();
  if (res.error && missingColumn(res.error)) {
    res = await supabase.from("items")
      .select("id, store_id, name, size, color, archived, catalog_id, quantity, sku")
      .eq("id", id).maybeSingle() as never;
  }
  if (res.error && missingColumn(res.error)) {
    res = await supabase.from("items").select(CLASH_COLS_CORE).eq("id", id).maybeSingle() as never;
  }
  return { row: (res.data ?? null) as ItemRow | null, error: res.error };
}

/** Visible stores (RLS): id -> name. Employee sees only member stores. */
async function visibleStores(supabase: Supabase) {
  const { data, error } = await supabase.from("stores").select("id, name, status");
  return {
    stores: (data ?? []) as { id: string; name: string; status: string }[],
    error,
  };
}

async function storeNameOf(supabase: Supabase, storeId: string) {
  const { data } = await supabase.from("stores").select("name").eq("id", storeId).maybeSingle();
  return (data?.name as string | undefined) ?? null;
}

/** Named, plain-language clash rejection (BIN-01): nothing was changed. */
async function clashResult(supabase: Supabase, tr: Awaited<ReturnType<typeof getTr>>, clash: NonNullable<ReturnType<typeof findEditClash>>) {
  const store = await storeNameOf(supabase, clash.storeId);
  return { ok: false as const, error: clashMessage(tr, clash, store, await getLang()) };
}

/**
 * One set-based update over a group of rows, verified: a statement that
 * touches fewer rows than expected (RLS-filtered, stale ids) is an error,
 * never a silent success (F-16). A single UPDATE is atomic in Postgres, so
 * a rename group either lands everywhere or nowhere.
 */
async function updateGroup(supabase: Supabase, ids: string[], fields: Record<string, unknown>) {
  if (!ids.length || !Object.keys(fields).length) return { error: null as unknown, touched: 0 };
  const { data, error } = await supabase.from("items").update(fields).in("id", ids).select("id");
  if (error) return { error: error as unknown, touched: 0 };
  return { error: null as unknown, touched: (data ?? []).length };
}

const rpcMissing = (error: { code?: string } | null | undefined) =>
  error?.code === "PGRST202" || error?.code === "42883";

function revalidateInventory() {
  revalidatePath("/inventory");
  revalidatePath("/inventory/setup");
  revalidatePath("/inventory/add");
  revalidatePath("/sell");
  revalidatePath("/stores", "layout");
  revalidatePath("/dashboard");
}

/** Owner, or store still in setup mode -> change directly; otherwise needs approval. */
async function canEditDirectly(storeId: string) {
  const profile = await getCurrentProfile();
  if (!profile) return false;
  if (profile.role === "owner") return true;
  const supabase = await createClient();
  const { data } = await supabase.from("stores").select("inventory_locked_at").eq("id", storeId).single();
  return !!data && data.inventory_locked_at === null;
}

/** Several cards for one payment: remembered so the card report can match each charge (migration 31). */
async function saveCardParts(supabase: Awaited<ReturnType<typeof createClient>>, ref: string, parts?: number[]) {
  if (!parts || parts.length < 2) return;
  const { error } = await supabase.rpc("set_card_parts", { p_ref: ref, p_parts: parts });
  if (error && error.code !== "PGRST202") console.error("set_card_parts failed", error.code);
}

async function sellItemImpl(input: {
  itemId: string; quantity: number; payment?: PaymentInput; proofPath?: string | null; requestId?: string;
}): Promise<ActionResult<SellResult>> {
  const tr = await getTr();
  const parsed = z.object({ itemId: uuid, quantity: qty, payment: paymentSchema.optional(), proofPath: proofSchema, requestId: uuid.optional() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: validationMessage(parsed.error, tr) };
  const payment = parsed.data.payment ?? { method: "cash" as const };
  const proof = parsed.data.proofPath ?? null;
  const supabase = await createClient();
  const base = {
    p_item_id: parsed.data.itemId, p_qty: parsed.data.quantity,
    p_payment_method: payment.method, p_cash_cents: payment.method === "split" ? payment.cash_cents ?? null : null,
  };
  const full = {
    ...base, p_payment_other: payment.method === "other" ? payment.other_name ?? null : null, p_proof_path: proof,
  };
  // One request id per checkout intent (migration 38): a retry after a
  // lost response returns the first sale instead of selling twice.
  let { data, error } = parsed.data.requestId
    ? await supabase.rpc("sell_item_once", { p_request_id: parsed.data.requestId, ...full })
    : await supabase.rpc("sell_item", full);
  if (parsed.data.requestId && rpcMissing(error)) {
    ({ data, error } = await supabase.rpc("sell_item", full));
  }
  // Database not updated yet (migration 20261128000016): the old function still records plain sales.
  if (error?.code === "PGRST202") {
    if (payment.method === "other" || proof) return { ok: false, error: tr("errors.paymentNeedsUpdate") };
    ({ data, error } = await supabase.rpc("sell_item", base));
    if (error?.code === "PGRST202") {
      ({ data, error } = await supabase.rpc("sell_item", { p_item_id: parsed.data.itemId, p_qty: parsed.data.quantity }));
    }
  }
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidateInventory();
  revalidatePath("/sales");
  revalidatePath("/sell");
  const result = data as SellResult;
  await saveCardParts(supabase, result.sale_id, payment.card_parts);
  result.receipt = await receiptFor(result.sale_id);
  return { ok: true, data: result };
}

/** Several variations in one checkout, all or nothing (sell_cart). */
async function sellCartImpl(input: { lines: CartLineInput[]; payment: PaymentInput; proofPath?: string | null; requestId?: string }): Promise<ActionResult<CartResult>> {
  const tr = await getTr();
  const parsed = cartSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: validationMessage(parsed.error, tr) };
  const { lines, payment } = parsed.data;
  const proof = parsed.data.proofPath ?? null;
  const supabase = await createClient();
  const base = {
    p_lines: lines.map((l) => ({ item_id: l.itemId, quantity: l.quantity })),
    p_payment_method: payment.method,
    p_cash_cents: payment.method === "split" ? payment.cash_cents ?? null : null,
  };
  const full = {
    ...base, p_payment_other: payment.method === "other" ? payment.other_name ?? null : null, p_proof_path: proof,
  };
  const requestId = parsed.data.requestId;
  let { data, error } = requestId
    ? await supabase.rpc("sell_cart_once", { p_request_id: requestId, ...full })
    : await supabase.rpc("sell_cart", full);
  if (requestId && rpcMissing(error)) {
    ({ data, error } = await supabase.rpc("sell_cart", full));
  }
  // Database not updated yet: migration 16 (other/proof) or 15 (carts).
  if (error?.code === "PGRST202") {
    if (payment.method === "other" || proof) return { ok: false, error: tr("errors.paymentNeedsUpdate") };
    ({ data, error } = await supabase.rpc("sell_cart", base));
    if (error?.code === "PGRST202") return { ok: false, error: tr("errors.cartNeedsUpdate") };
  }
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidateInventory();
  revalidatePath("/sales");
  revalidatePath("/sell");
  const result = data as CartResult;
  await saveCardParts(supabase, result.cart_id, payment.card_parts);
  result.receipt = await receiptFor(result.cart_id);
  return { ok: true, data: result };
}

async function createItemImpl(input: unknown): Promise<ActionResult> {
  const tr = await getTr();
  const parsed = newItemSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: validationMessage(parsed.error, tr) };
  if (badImage(parsed.data.image_path) || badImage(parsed.data.variant_image_path) || badImage(parsed.data.variation_image_path)) {
    return { ok: false, error: tr("errors.invalidPhoto") };
  }
  const supabase = await createClient();
  // Retry of a save that already landed (same client row id): success,
  // not a duplicate error (F-14).
  if (parsed.data.id) {
    const { data: existing, error: existingError } = await supabase.from("items")
      .select("id").eq("id", parsed.data.id).maybeSingle();
    if (existingError) return { ok: false, error: friendlyError(existingError, tr) };
    if (existing) { revalidateInventory(); return { ok: true, message: tr("bulk.alreadySaved") }; }
  }
  if (parsed.data.sku) {
    const taken = await skuTaken(supabase, parsed.data.store_id, parsed.data.sku, parsed.data.id);
    if (taken.error) return { ok: false, error: friendlyError(taken.error as never, tr) };
    if (taken.row) return { ok: false, error: tr("scan.duplicateInStore", { code: parsed.data.sku }) };
  }
  // business_id is filled by trigger from the store; RLS checks membership.
  const { variation_image_path, tags, location, ...row } = parsed.data;
  // Optional columns only when set, so inserts work before their migrations.
  const alt = row.alt_name !== undefined
    ? altFields(row.name, row.alt_name ?? "", await getLang()) : {};
  const insertRow: Record<string, unknown> = {
    ...row, ...alt, ...(variation_image_path ? { variation_image_path } : {}), ...(tags?.length ? { tags } : {}),
    ...(location ? { location } : {}), ...(row.brand ? {} : { brand: undefined }),
  };
  let { error } = await supabase.from("items").insert(insertRow);
  let altUnavailable = false;
  if (error && missingColumn(error)) {
    altUnavailable = !!insertRow.alt_name;
    ({ error } = await supabase.from("items").insert(stripAltFields(insertRow)));
  }
  if (error) {
    // Lost the race with our own retry: the row id is already there.
    if (error.code === "23505" && parsed.data.id) {
      const { data: existing } = await supabase.from("items").select("id").eq("id", parsed.data.id).maybeSingle();
      if (existing) { revalidateInventory(); return { ok: true, message: tr("bulk.alreadySaved") }; }
    }
    return { ok: false, error: friendlyError(error, tr) };
  }
  revalidateInventory();
  return {
    ok: true,
    message: altUnavailable ? tr("altName.notSavedYet") : tr("toasts.itemAdded"),
  };
}

/**
 * Creates variations, possibly across several picked stores (REQ-2).
 * Per-store partial success: a store that fails (barcode clash, not a
 * member store, insert error) is reported by name and never blocks the
 * other stores. Existing variations in a store are skipped and reported
 * per store, never overwritten. Checks are targeted lookups, never table
 * scans (BIN-02/13). Duplicate variations inside the batch merge (BIN-06).
 * Returns the inserted rows so callers merge them into catalog state.
 * Before migration 39 the alt-name fields are stripped and reported via
 * altUnavailable instead of failing the save.
 */
async function createItemsCore(
  supabase: Supabase, tr: Awaited<ReturnType<typeof getTr>>, input: unknown,
): Promise<CreateCardResult> {
  const parsed = newItemsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: validationMessage(parsed.error, tr) };
  if (parsed.data.some((r) => badImage(r.image_path) || badImage(r.variant_image_path) || badImage(r.variation_image_path))) {
    return { ok: false, error: tr("errors.invalidPhoto") };
  }
  const deduped = dedupeCreateRows(parsed.data);
  const wanted = deduped.rows;
  const labelOf = (r: (typeof wanted)[number]) => variantLabel(r.size, r.color) || r.name;
  const { stores: visible, error: storesError } = await visibleStores(supabase);
  if (storesError) return { ok: false, error: friendlyError(storesError, tr) };
  const storeName = new Map(visible.map((st) => [st.id, st.name]));
  const perStore = new Map<string, StoreOutcome>();
  const outcome = (storeId: string) => {
    let o = perStore.get(storeId);
    if (!o) {
      o = { storeId, storeName: storeName.get(storeId) ?? "", added: 0, skipped: [] };
      perStore.set(storeId, o);
    }
    return o;
  };
  for (const r of wanted) outcome(r.store_id);
  const outcomes = () => [...perStore.values()];

  // Employee may add only to member stores (RLS-visible). A picked store
  // they cannot see fails plainly for that store only; the rest still save.
  const memberRows = wanted.filter((r) => storeName.has(r.store_id));
  for (const r of wanted) {
    if (!storeName.has(r.store_id)) outcome(r.store_id).failed = tr("stores.onlyYourStores");
  }
  if (!memberRows.length) {
    return { ok: false, error: tr("stores.onlyYourStores"), perStore: outcomes() } as CreateCardResult;
  }

  // Skip size/color combinations the product already has (e.g. a retry after a
  // save that did go through) instead of failing the whole batch. Same rule as
  // the items_variant_unique index: store + name + size + color, case-insensitive.
  // Archived copies count for catalog_id reuse but do not block a fresh row
  // in another store; in the same store an archived copy is reported skipped
  // (bring it back from the catalog, so its history stays one row).
  const norm = normalizeIdentity;
  const names = [...new Map(memberRows.map((r) => [norm(r.name), r.name.trim()])).values()];
  type ExistingRow = { id: string; store_id: string; name: string; size: string | null; color: string | null; sku: string | null; catalog_id?: string | null; archived?: boolean };
  const loadExisting = (columns: string) => Promise.all(names.map((name) =>
    fetchAllPages<ExistingRow>((from, to) => supabase.from("items").select(columns)
      .ilike("name", ilikeNamePattern(name))
      .order("name").order("id").range(from, to) as never)));
  let pages = await loadExisting("id, store_id, name, size, color, sku, catalog_id, archived");
  if (pages.some((pg) => pg.error && missingColumn(pg.error))) {
    pages = await loadExisting("id, store_id, name, size, color, sku, archived");
  }
  const lookupError = pages.find((pg) => pg.error)?.error;
  if (lookupError) return { ok: false, error: friendlyError(lookupError as never, tr) };
  const existing = pages.flatMap((pg) => pg.rows)
    .filter((r) => names.some((n) => norm(n) === norm(r.name)));
  const wantedIds = memberRows.map((r) => r.id).filter(Boolean) as string[];
  const landedIds = new Set<string>();
  if (wantedIds.length) {
    const { data: landed, error: landedError } = await supabase.from("items")
      .select("id").in("id", wantedIds);
    if (landedError) return { ok: false, error: friendlyError(landedError, tr) };
    for (const r of landed ?? []) landedIds.add(r.id as string);
  }
  const taken = new Set(existing.map(variantKeyOf));
  const isSkipped = (r: (typeof wanted)[number]) =>
    taken.has(variantKeyOf(r)) || (!!r.id && landedIds.has(r.id));
  let fresh = memberRows.filter((r) => !isSkipped(r));
  const skippedRows = memberRows.filter(isSkipped);
  for (const r of skippedRows) outcome(r.store_id).skipped.push(labelOf(r));
  const skipped = skippedRows.map(labelOf);

  // Adopted maker barcodes must be unique in the store, and within the
  // batch. A clash drops only that variation in that store (reported),
  // never the whole card and never silently.
  const skus = [...new Set(fresh.map((r) => (r.sku ?? "").trim()).filter(Boolean))];
  const takenSkus = new Set<string>();
  if (skus.length) {
    const storeIds = [...new Set(fresh.map((r) => r.store_id))];
    const skuPages = await Promise.all(skus.map((sku) =>
      fetchAllPages<{ store_id: string; sku: string | null }>((from, to) =>
        supabase.from("items").select("store_id, sku")
          .in("store_id", storeIds).eq("archived", false).ilike("sku", ilikeExact(sku))
          .order("id").range(from, to) as never)));
    const skuError = skuPages.find((pg) => pg.error)?.error;
    if (skuError) return { ok: false, error: friendlyError(skuError as never, tr) };
    for (const r of skuPages.flatMap((pg) => pg.rows)) {
      if (r.sku) takenSkus.add(`${r.store_id}|${norm(r.sku)}`);
    }
  }
  if (deduped.skuClash) {
    // Same code twice in one store inside the batch: keep the first row
    // carrying it, report the rest for that store.
    const seen = new Set<string>();
    fresh = fresh.filter((r) => {
      const k = `${r.store_id}|${norm(r.sku ?? "")}`;
      if (r.sku && norm(r.sku) === norm(deduped.skuClash) && seen.has(k)) {
        outcome(r.store_id).failed = tr("scan.duplicateInStore", { code: deduped.skuClash });
        outcome(r.store_id).skipped.push(labelOf(r));
        return false;
      }
      if (r.sku) seen.add(k);
      return true;
    });
  }
  fresh = fresh.filter((r) => {
    if (!r.sku) return true;
    const k = `${r.store_id}|${norm(r.sku)}`;
    if (takenSkus.has(k)) {
      outcome(r.store_id).failed = tr("scan.duplicateInStore", { code: r.sku });
      outcome(r.store_id).skipped.push(labelOf(r));
      return false;
    }
    takenSkus.add(k);
    return true;
  });

  if (fresh.length === 0) {
    const anyFailed = outcomes().some((o) => o.failed);
    const existingIds = [...new Set([
      ...existing.filter((r) => skippedRows.some((w) => variantKeyOf(w) === variantKeyOf(r))).map((r) => r.id),
      ...landedIds,
    ])];
    let items: Item[] = [];
    if (existingIds.length) {
      const insertCols = ITEM_COLUMNS.replace(", stock_status", "");
      let res = await supabase.from("items").select(insertCols).in("id", existingIds);
      if (res.error && missingColumn(res.error)) {
        res = await supabase.from("items").select(stripAltColumns(insertCols)).in("id", existingIds);
      }
      if (res.error && missingColumn(res.error)) {
        res = await supabase.from("items").select(stripOptionalColumns(insertCols)).in("id", existingIds);
      }
      if (!res.error) {
        items = ((res.data ?? []) as unknown as Record<string, unknown>[]).map(normalizeItem) as Item[];
      }
    }
    if (anyFailed && !skippedRows.length) {
      return { ok: false, error: outcomes().find((o) => o.failed)?.failed ?? tr("errors.invalidInput") };
    }
    return {
      ok: true, added: 0, skipped, items, alreadySaved: !anyFailed,
      perStore: outcomes(), partial: anyFailed || undefined,
    };
  }
  // Same variation in several stores = one catalog product: rows sharing
  // name+size+color share a catalog_id. Reuse an existing catalog_id when
  // the variation already exists (live or archived) in another store.
  const catalogByKey = new Map<string, string>();
  for (const r of existing) {
    if (r.catalog_id) catalogByKey.set([norm(r.name), norm(r.size), norm(r.color)].join("|"), r.catalog_id);
  }
  const lang = await getLang();
  let altUnavailable = false;
  const buildRow = (r: (typeof fresh)[number]) => {
    const { variation_image_path, tags, location, ...rest } = r;
    const k = [norm(r.name), norm(r.size), norm(r.color)].join("|");
    if (!catalogByKey.has(k)) catalogByKey.set(k, crypto.randomUUID());
    const alt = r.alt_name !== undefined
      ? altFields(r.name, r.alt_name ?? "", lang)
      : {};
    return {
      ...rest, ...alt, catalog_id: r.catalog_id ?? catalogByKey.get(k),
      ...(variation_image_path ? { variation_image_path } : {}), ...(tags?.length ? { tags } : {}),
      ...(location ? { location } : {}), ...(r.brand ? {} : { brand: undefined }),
    } as Record<string, unknown>;
  };
  const insertCols = ITEM_COLUMNS.replace(", stock_status", "");
  const insertRows = async (rows: Record<string, unknown>[]) => {
    let res = await supabase.from("items").insert(rows).select(insertCols);
    if (res.error && missingColumn(res.error)) {
      // Before migration 39: no alt columns. Strip and retry; the caller
      // is told the other-language name did not save yet.
      altUnavailable = rows.some((r) => r.alt_name);
      res = await supabase.from("items")
        .insert(rows.map(stripAltFields)).select(stripAltColumns(insertCols));
    }
    if (res.error && missingColumn(res.error)) {
      // Before migration 34 there is no catalog_id column: insert without it.
      res = await supabase.from("items")
        .insert(rows.map((r) => {
          const { catalog_id: _c, tags: _t, location: _l, brand: _b, ...rest } = stripAltFields(r);
          void _c; void _t; void _l; void _b; return rest;
        }))
        .select(stripOptionalColumns(insertCols));
    }
    return res;
  };
  // Insert per store so one store's failure cannot roll back the others.
  const items: Item[] = [];
  let added = 0;
  const byStore = new Map<string, (typeof fresh)[number][]>();
  for (const r of fresh) byStore.set(r.store_id, [...(byStore.get(r.store_id) ?? []), r]);
  for (const [storeId, storeRows] of byStore) {
    const rows = storeRows.map(buildRow);
    const res = await insertRows(rows);
    if (res.error && storeRows.length > 1) {
      // Narrow the failure to the exact variations: retry one by one.
      const landed: Item[] = [];
      let lastError: unknown = null;
      for (let i = 0; i < storeRows.length; i++) {
        const one = await insertRows([rows[i]]);
        if (one.error) {
          lastError = one.error;
          outcome(storeId).skipped.push(labelOf(storeRows[i]));
        } else {
          landed.push(...((one.data ?? []) as unknown as Record<string, unknown>[]).map(normalizeItem) as Item[]);
        }
      }
      items.push(...landed);
      added += landed.length;
      outcome(storeId).added += landed.length;
      if (lastError) outcome(storeId).failed = friendlyError(lastError as never, tr);
      continue;
    }
    if (res.error) {
      outcome(storeId).failed = friendlyError(res.error, tr);
      outcome(storeId).skipped.push(...storeRows.map(labelOf));
      continue;
    }
    const landed = ((res.data ?? []) as unknown as Record<string, unknown>[]).map(normalizeItem) as Item[];
    items.push(...landed);
    added += landed.length;
    outcome(storeId).added += landed.length;
  }
  // Alt name is product-level: when adding variations to an existing
  // product with an alt name, land it on the existing rows too (archived
  // copies included). Best-effort under RLS/lock rules; the new rows
  // already carry it.
  const altRow = fresh.find((r) => r.alt_name !== undefined);
  if (altRow && !altUnavailable && added > 0 && existing.length) {
    const alt = altFields(altRow.name, altRow.alt_name ?? "", lang);
    const ids = existing
      .filter((r) => norm(r.name) === norm(altRow.name))
      .map((r) => r.id);
    if (ids.length) {
      await supabase.from("items").update(alt).in("id", ids);
    }
  }
  const anyFailed = outcomes().some((o) => o.failed);
  if (added === 0 && anyFailed && !skippedRows.length) {
    return { ok: false, error: outcomes().find((o) => o.failed)?.failed ?? tr("errors.invalidInput") };
  }
  return {
    ok: true, added, skipped, items,
    perStore: outcomes(), partial: anyFailed || undefined,
    altUnavailable: altUnavailable || undefined,
  };
}

async function createItemsImpl(input: unknown): Promise<ActionResult<AddVariationsResult>> {
  const tr = await getTr();
  const supabase = await createClient();
  const result = await createItemsCore(supabase, tr, input);
  if (!result.ok) return result;
  revalidateInventory();
  const lines = (result.perStore ?? [])
    .filter((o) => o.added || o.skipped.length || o.failed)
    .map((o) => o.failed
      ? tr("stores.outcomeFailed", { name: o.storeName, reason: o.failed })
      : o.skipped.length
        ? tr("stores.outcomeSkipped", { name: o.storeName, list: o.skipped.join(", ") })
        : tr("stores.outcomeAdded", { name: o.storeName, count: o.added }));
  const multi = (result.perStore ?? []).length > 1;
  return {
    ok: true,
    data: {
      added: result.added, skipped: result.skipped, items: result.items,
      alreadySaved: result.alreadySaved, perStore: result.perStore,
      partial: result.partial, altUnavailable: result.altUnavailable,
    },
    message: result.alreadySaved
      ? tr("bulk.alreadySaved")
      : [
          multi ? lines.join(" · ") : result.skipped.length
            ? tr("toasts.addedSomeSkipped", { count: result.added, list: result.skipped.join(", ") })
            : tr("toasts.itemsAdded", { count: result.added }),
          result.altUnavailable ? tr("altName.notSavedYet") : "",
        ].filter(Boolean).join(" "),
  };
}

/**
 * Quick setup Save all (BIN-13): every card in ONE server action instead of
 * one Worker request + full scans per card. Cards run sequentially so
 * barcode/catalog checks see earlier cards; each card keeps its own
 * all-or-nothing outcome and the inserted rows come back for state merge.
 */
async function createItemsBatchImpl(cards: unknown): Promise<ActionResult<CreateItemsBatchResult>> {
  const tr = await getTr();
  const parsed = z.array(z.unknown()).min(1).max(50).safeParse(cards);
  if (!parsed.success) return { ok: false, error: tr("errors.invalidInput") };
  const supabase = await createClient();
  const results: CreateCardResult[] = [];
  for (const card of parsed.data) results.push(await createItemsCore(supabase, tr, card));
  if (results.some((r) => r.ok)) revalidateInventory();
  return { ok: true, data: { cards: results } };
}

/**
 * Edits one variation. Shared product info (name, category, price, cost,
 * brand, tags, product photo) follows the catalog copies in other stores;
 * quantity, size, color, SKU and rack stay per store.
 *
 * Approval: in a locked store an employee's shared/stock fields (brand and
 * tags included) go through owner approval as one request. Only photos and
 * rack location apply directly, as before.
 *
 * Atomicity (BIN-01/08): a rename/size/color change is pre-flight checked
 * against every affected store before anything is written, so a clash is a
 * clean rejection with nothing changed. The write itself goes through the
 * apply_item_edit RPC (migration 37, one transaction incl. catalog copies
 * the caller cannot see under RLS); before that migration runs, grouped
 * set-based updates with verified row counts do the same for visible rows.
 *
 * renameProduct: the name change applies to the whole product (every
 * variation in this store + their catalog copies), not just this variation.
 * Other fields keep their usual scope.
 */
async function saveItemEditImpl(input: {
  itemId: string; changes: unknown; reason?: string; renameProduct?: boolean;
}): Promise<ActionResult<"applied" | "requested">> {
  const tr = await getTr();
  const id = uuid.safeParse(input.itemId);
  const changes = itemFields.partial().safeParse(input.changes);
  if (!id.success || !changes.success) {
    return { ok: false, error: changes.error ? validationMessage(changes.error, tr) : tr("errors.invalidItem") };
  }
  const { image_path, variant_image_path, variation_image_path, location, ...rest } = changes.data;
  const approvalDiff = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
  const raw = input.changes as object;
  const directDiff: Record<string, unknown> = {};
  if ("image_path" in raw) directDiff.image_path = image_path ?? null;
  if ("variant_image_path" in raw) directDiff.variant_image_path = variant_image_path ?? null;
  if ("variation_image_path" in raw) directDiff.variation_image_path = variation_image_path ?? null;
  if (location !== undefined) directDiff.location = location;
  if (!Object.keys(approvalDiff).length && !Object.keys(directDiff).length) {
    return { ok: false, error: tr("errors.NO_CHANGES") };
  }
  if (badImage(directDiff.image_path as string | null) || badImage(directDiff.variant_image_path as string | null)
    || badImage(directDiff.variation_image_path as string | null)) {
    return { ok: false, error: tr("errors.invalidPhoto") };
  }

  const supabase = await createClient();
  const { row: item, error: itemError } = await fetchItemRow(supabase, id.data);
  if (itemError) return { ok: false, error: friendlyError(itemError, tr) };
  if (!item) return { ok: false, error: tr("errors.ITEM_NOT_FOUND") };

  // Other-language name (REQ-1): manual only. A rename clears it unless
  // the same save carries a confirmed/edited alt name. Before migration
  // 39 (alt_name undefined on the row) nothing alt-shaped is sent.
  const altEnabled = item.alt_name !== undefined;
  if ("alt_name" in approvalDiff) {
    if (!altEnabled) return { ok: false, error: tr("altName.unavailable") };
    Object.assign(approvalDiff, altFields(
      typeof approvalDiff.name === "string" ? approvalDiff.name : item.name,
      (approvalDiff.alt_name as string | null) ?? "", await getLang()));
  } else if (altEnabled && typeof approvalDiff.name === "string"
    && normIdentity(approvalDiff.name) !== normIdentity(item.name)) {
    Object.assign(approvalDiff, { alt_name: null, alt_lang: null, alt_source: null });
  }

  const copiesRes = await fetchCatalogCopies(supabase, [item]);
  if (copiesRes.error) return { ok: false, error: friendlyError(copiesRes.error as never, tr) };
  const copies = copiesRes.rows;

  // Whole-product rename / alt name: sibling variations in this store
  // (archived included, so removed copies stay current) and their copies.
  let nameRows: ItemRow[] = [item, ...copies];
  if ((input.renameProduct && typeof approvalDiff.name === "string") || "alt_name" in approvalDiff) {
    const storeRes = await fetchRowsByNames(supabase, [item.store_id], [item.name], true);
    if (storeRes.error) return { ok: false, error: friendlyError(storeRes.error, tr) };
    const siblings = storeRes.rows.filter((r) => r.id !== item.id
      && normIdentity(r.name) === normIdentity(item.name));
    const sibCopiesRes = await fetchCatalogCopies(supabase, siblings);
    if (sibCopiesRes.error) return { ok: false, error: friendlyError(sibCopiesRes.error as never, tr) };
    const byId = new Map([...nameRows, ...siblings, ...sibCopiesRes.rows].map((r) => [r.id, r]));
    nameRows = [...byId.values()];
  }

  // Pre-flight: rename/size/color must not clash or merge in any affected
  // store (this store, catalog-copy stores, sibling-copy stores).
  if ("name" in approvalDiff || "size" in approvalDiff || "color" in approvalDiff) {
    const newName = typeof approvalDiff.name === "string" ? approvalDiff.name : item.name;
    const targets: EditTarget[] = nameRows.filter((r) => !r.archived).map((r) => r.id === item.id
      ? {
          id: r.id, store_id: r.store_id, currentName: r.name, name: newName,
          size: "size" in approvalDiff ? approvalDiff.size as string | null : r.size ?? null,
          color: "color" in approvalDiff ? approvalDiff.color as string | null : r.color ?? null,
          changed: normIdentity(newName) !== normIdentity(r.name)
            || ("size" in approvalDiff && normIdentity(approvalDiff.size as string | null) !== normIdentity(r.size))
            || ("color" in approvalDiff && normIdentity(approvalDiff.color as string | null) !== normIdentity(r.color)),
        }
      : {
          id: r.id, store_id: r.store_id, currentName: r.name, name: newName,
          size: r.size ?? null, color: r.color ?? null,
          changed: normIdentity(newName) !== normIdentity(r.name),
        });
    const allRes = await fetchRowsByNames(supabase, targets.map((t) => t.store_id), targets.map((t) => t.name));
    if (allRes.error) return { ok: false, error: friendlyError(allRes.error, tr) };
    const clash = findEditClash(allRes.rows, targets);
    if (clash) return clashResult(supabase, tr, clash);
  }
  if (typeof approvalDiff.sku === "string" && approvalDiff.sku.trim()) {
    const taken = await skuTaken(supabase, item.store_id, approvalDiff.sku, id.data);
    if (taken.error) return { ok: false, error: friendlyError(taken.error as never, tr) };
    if (taken.row) return { ok: false, error: tr("scan.duplicateInStore", { code: approvalDiff.sku.trim() }) };
  }

  const appliedMessage = () => {
    const keys = [...Object.keys(approvalDiff), ...Object.keys(directDiff)];
    if (keys.length === 1 && keys[0] === "tags") return tr("tags.saved");
    if (keys.length === 1 && keys[0] === "location") return tr("pieces.locationSaved");
    const photoKeys = ["image_path", "variant_image_path", "variation_image_path"].filter((k) => k in directDiff);
    if (photoKeys.length && keys.length === photoKeys.length) {
      return photoKeys.some((k) => directDiff[k]) ? tr("toasts.photoUpdated") : tr("toasts.photoRemoved");
    }
    return tr("toasts.itemUpdated");
  };

  if (Object.keys(approvalDiff).length && !(await canEditDirectly(item.store_id))) {
    // File the request first: if it fails (e.g. already pending) the photo
    // must not apply on its own and leave a half-done edit behind.
    const { error } = await supabase.rpc("request_approval", {
      p_kind: "edit_item", p_target_id: id.data, p_reason: input.reason ?? null,
      p_changes: {
        ...approvalDiff,
        ...(input.renameProduct && "name" in approvalDiff ? { _rename_product: true } : {}),
      },
    });
    if (error) return { ok: false, error: friendlyError(error, tr) };
    if (Object.keys(directDiff).length) {
      const { error: photoRpcError } = await supabase.rpc("apply_item_edit", {
        p_item_id: id.data, p_changes: directDiff, p_rename_product: false,
      });
      if (!photoRpcError) {
        revalidateInventory();
        revalidatePath("/approvals");
        return { ok: true, data: "requested", message: tr("toasts.editRequested") };
      }
      if (!rpcMissing(photoRpcError)) return { ok: false, error: tr("errors.partialSave") };
      const photoRows = "image_path" in directDiff ? [item, ...copies] : [item];
      const { image_path: _img, ...ownDirect } = directDiff;
      void _img;
      let applied = true;
      if ("image_path" in directDiff) {
        const r = await updateGroup(supabase, photoRows.map((r) => r.id), { image_path: directDiff.image_path });
        applied = !r.error && r.touched === photoRows.length;
      }
      if (applied && Object.keys(ownDirect).length) {
        const r = await updateGroup(supabase, [item.id], ownDirect);
        applied = !r.error && r.touched === 1;
      }
      if (!applied) return { ok: false, error: tr("errors.partialSave") };
    }
    revalidateInventory();
    revalidatePath("/approvals");
    return { ok: true, data: "requested", message: tr("toasts.editRequested") };
  }

  // Direct edit: one transaction in the database when migration 37 is in.
  const allChanges = { ...approvalDiff, ...directDiff };
  const { error: rpcError } = await supabase.rpc("apply_item_edit", {
    p_item_id: id.data, p_changes: allChanges, p_rename_product: !!input.renameProduct,
  });
  if (!rpcError) {
    revalidateInventory();
    return { ok: true, data: "applied", message: appliedMessage() };
  }
  if (!rpcMissing(rpcError)) return { ok: false, error: friendlyError(rpcError, tr) };

  // Pre-migration fallback: grouped set-based updates, each verified.
  const ownDiff = Object.fromEntries(Object.entries(allChanges)
    .filter(([k]) => ["sku", "size", "color", "low_stock_threshold", "variant_image_path", "variation_image_path", "location"].includes(k)));
  const sharedDiff = Object.fromEntries(Object.entries(allChanges)
    .filter(([k]) => ["category", "price_cents", "cost_cents", "brand", "tags", "image_path"].includes(k)));
  const altDiff = Object.fromEntries(Object.entries(allChanges)
    .filter(([k]) => ["alt_name", "alt_lang", "alt_source"].includes(k)));
  const sharedIds = [item, ...copies].map((r) => r.id);
  const nameIds = nameRows.map((r) => r.id);
  const groups: { ids: string[]; fields: Record<string, unknown> }[] = [];
  if (Object.keys(ownDiff).length) groups.push({ ids: [item.id], fields: ownDiff });
  if ("name" in approvalDiff && nameIds.length === sharedIds.length) {
    // Name travels with the other shared fields in one atomic statement.
    groups.push({ ids: sharedIds, fields: { ...sharedDiff, ...altDiff, name: approvalDiff.name } });
  } else {
    if (Object.keys(sharedDiff).length) groups.push({ ids: sharedIds, fields: sharedDiff });
    const nameAlt = {
      ...("name" in approvalDiff ? { name: approvalDiff.name } : {}), ...altDiff,
    };
    if (Object.keys(nameAlt).length) groups.push({ ids: nameIds, fields: nameAlt });
  }
  let appliedAny = false;
  for (const g of groups) {
    const r = await updateGroup(supabase, g.ids, g.fields);
    if (r.error || r.touched !== g.ids.length) {
      if (appliedAny) return { ok: false, error: tr("errors.partialSave") };
      return { ok: false, error: r.error ? friendlyError(r.error as never, tr) : tr("errors.UPDATE_NO_ROW") };
    }
    appliedAny = true;
  }
  revalidateInventory();
  return { ok: true, data: "applied", message: appliedMessage() };
}

/**
 * Edits a whole product: the same changes (name, category, photo, price…)
 * land on every variation in this store and on their catalog copies in
 * other stores. Quantities stay per store.
 *
 * Addressed by stable variation ids when the caller has them (itemIds), so
 * a product renamed elsewhere meanwhile is still the product being edited;
 * the (storeId, name) snapshot is only a fallback for older callers.
 *
 * Atomicity (BIN-01/08): the rename is pre-flight checked across every
 * affected store before anything is written — a clash (including renaming
 * onto an existing product name, which would merge the two) is a clean
 * rejection with nothing changed and the draft intact. Direct edits run in
 * one database transaction via apply_product_edit (migration 37); before
 * that migration, grouped set-based updates with verified row counts.
 *
 * Approval: an employee in a locked store files one request per variation
 * (shared fields are marked product-wide, so approving any one of them
 * syncs the whole product and its catalog copies). A pending request on
 * any variation blocks the whole save up front, before anything is filed
 * or the photo is applied. The photo itself still applies right away.
 *
 * Photo scope: with photoScope "product" the new product photo is saved on
 * the one variation the product photo is read from (photoItemId) and its
 * catalog copies, so each variation keeps its own photo. "all" (the
 * default) writes it everywhere.
 */
async function saveProductEditImpl(input: {
  storeId: string; name: string; itemIds?: string[]; changes: unknown; reason?: string;
  photoScope?: "product" | "all"; photoItemId?: string;
}): Promise<ActionResult> {
  const tr = await getTr();
  const parsed = z.object({
    storeId: uuid, name: z.string().trim().min(1, "validation.nameTooLong").max(200, "validation.nameTooLong"),
    itemIds: z.array(uuid).min(1).max(500).optional(),
  }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("errors.invalidProduct") };
  const parsedChanges = itemFields.partial().safeParse(input.changes ?? {});
  if (!parsedChanges.success) return { ok: false, error: validationMessage(parsedChanges.error, tr) };
  const PRODUCT_FIELDS = ["name", "category", "image_path", "price_cents", "cost_cents", "low_stock_threshold", "brand", "tags", "alt_name", "alt_lang", "alt_source"];
  const changes = Object.fromEntries(Object.entries(parsedChanges.data)
    .filter(([k, v]) => PRODUCT_FIELDS.includes(k) && v !== undefined));
  if (!Object.keys(changes).length) return { ok: false, error: tr("errors.NO_CHANGES") };
  if (badImage(changes.image_path as string | null | undefined)) {
    return { ok: false, error: tr("errors.invalidPhoto") };
  }

  const supabase = await createClient();
  // Origin variations: by stable ids, or by name within the store.
  let origin: ItemRow[];
  if (parsed.data.itemIds?.length) {
    let { data, error } = await supabase.from("items").select(`${CLASH_COLS}, alt_name`)
      .in("id", parsed.data.itemIds).eq("archived", false);
    if (error && missingColumn(error)) {
      ({ data, error } = await supabase.from("items").select(CLASH_COLS)
        .in("id", parsed.data.itemIds).eq("archived", false) as never);
    }
    if (error && missingColumn(error)) {
      ({ data, error } = await supabase.from("items").select(CLASH_COLS_CORE)
        .in("id", parsed.data.itemIds).eq("archived", false) as never);
    }
    if (error) return { ok: false, error: friendlyError(error, tr) };
    origin = (data ?? []) as ItemRow[];
    if (origin.length !== parsed.data.itemIds.length
      || origin.some((r) => r.store_id !== parsed.data.storeId)) {
      return { ok: false, error: tr("errors.productNotFound") };
    }
  } else {
    const storeRes = await fetchRowsByNames(supabase, [parsed.data.storeId], [parsed.data.name]);
    if (storeRes.error) return { ok: false, error: friendlyError(storeRes.error, tr) };
    origin = storeRes.rows.filter((r) => normIdentity(r.name) === normIdentity(parsed.data.name));
    if (!origin.length) return { ok: false, error: tr("errors.productNotFound") };
  }
  // Alt name: manual only; rename clears unless confirmed in this save.
  const altEnabled = origin.some((r) => r.alt_name !== undefined);
  if ("alt_name" in changes) {
    if (!altEnabled) return { ok: false, error: tr("altName.unavailable") };
    Object.assign(changes, altFields(
      typeof changes.name === "string" ? changes.name : parsed.data.name,
      (changes.alt_name as string | null) ?? "", await getLang()));
  } else if (altEnabled && typeof changes.name === "string"
    && normIdentity(changes.name) !== normIdentity(parsed.data.name)) {
    Object.assign(changes, { alt_name: null, alt_lang: null, alt_source: null });
  }
  const copiesRes = await fetchCatalogCopies(supabase, origin);
  if (copiesRes.error) return { ok: false, error: friendlyError(copiesRes.error as never, tr) };
  // Archived copies/siblings are propagation targets (restore stays
  // current) but never approval or clash targets.
  const archivedSiblingsRes = await fetchRowsByNames(
    supabase, [parsed.data.storeId], [parsed.data.name], true);
  const archivedSiblings = (archivedSiblingsRes.rows ?? [])
    .filter((r) => r.archived && normIdentity(r.name) === normIdentity(parsed.data.name));
  const targets = [...new Map(
    [...origin, ...copiesRes.rows, ...archivedSiblings].map((r) => [r.id, r])).values()];
  const liveTargets = targets.filter((r) => !r.archived);
  const targetIds = targets.map((r) => r.id);
  const liveTargetIds = liveTargets.map((r) => r.id);

  // Pre-flight the rename across every affected store (BIN-01/08).
  if (typeof changes.name === "string") {
    const allRes = await fetchRowsByNames(supabase, targets.map((r) => r.store_id), [changes.name as string]);
    if (allRes.error) return { ok: false, error: friendlyError(allRes.error, tr) };
    const clash = findEditClash(allRes.rows, renameTargets(liveTargets, changes.name));
    if (clash) return clashResult(supabase, tr, clash);
  }

  const photoItem = input.photoScope === "product" && input.photoItemId
    ? targets.find((r) => r.id === input.photoItemId) : undefined;
  const photoRows = !("image_path" in changes) ? []
    : photoItem
      ? targets.filter((r) => r.id === photoItem.id
          || (!!photoItem.catalog_id && r.catalog_id === photoItem.catalog_id))
      : targets;
  const applyPhoto = async () => {
    if (!photoRows.length) return true;
    // Image-only RPC reaches catalog copies RLS hides from the caller.
    const { error: photoRpcError } = await supabase.rpc("apply_product_edit", {
      p_store_id: parsed.data.storeId,
      p_item_ids: origin.map((r) => r.id),
      p_changes: { image_path: changes.image_path },
      p_photo_item_id: photoItem?.id ?? null,
    });
    if (!photoRpcError) return true;
    if (!rpcMissing(photoRpcError)) return false;
    const r = await updateGroup(supabase, photoRows.map((x) => x.id), { image_path: changes.image_path });
    return !r.error && r.touched === photoRows.length;
  };

  const profile = await getCurrentProfile();
  const direct = profile?.role === "owner" || await canEditDirectly(parsed.data.storeId);

  if (!direct) {
    const { image_path: _img, ...uniform } = changes;
    void _img;
    if (!Object.keys(uniform).length) {
      if (!(await applyPhoto())) return { ok: false, error: tr("errors.UPDATE_NO_ROW") };
      revalidateInventory();
      return { ok: true, message: tr("toasts.productUpdated") };
    }
    // One pending request anywhere blocks the whole save before filing.
    const { data: pending, error: pendingError } = await supabase.from("approval_requests")
      .select("item_id").in("item_id", liveTargetIds).eq("kind", "edit_item").eq("status", "pending");
    if (pendingError) return { ok: false, error: friendlyError(pendingError, tr) };
    if (pending?.length) return { ok: false, error: tr("errors.REQUEST_ALREADY_PENDING") };
    let filed = 0;
    for (const itemId of liveTargetIds) {
      const { error } = await supabase.rpc("request_approval", {
        p_kind: "edit_item", p_target_id: itemId, p_reason: input.reason ?? null,
        p_changes: { ...uniform, _product_wide: true },
      });
      if (error) {
        return { ok: false, error: filed ? tr("errors.partialRequests") : friendlyError(error, tr) };
      }
      filed++;
    }
    if (!(await applyPhoto())) return { ok: false, error: tr("errors.partialSave") };
    revalidateInventory();
    revalidatePath("/approvals");
    return { ok: true, message: tr("toasts.changesRequested") };
  }

  // Direct edit: one transaction in the database when migration 37 is in.
  const { error: rpcError } = await supabase.rpc("apply_product_edit", {
    p_store_id: parsed.data.storeId,
    p_item_ids: origin.map((r) => r.id),
    p_changes: changes,
    p_photo_item_id: photoItem?.id ?? null,
  });
  if (!rpcError) {
    revalidateInventory();
    return { ok: true, message: tr("toasts.productUpdated") };
  }
  if (!rpcMissing(rpcError)) return { ok: false, error: friendlyError(rpcError, tr) };

  // Pre-migration fallback: grouped set-based updates, each verified.
  // Shared fields follow the origin store's permission (as propagation
  // always has); the per-store alert level only lands where the caller
  // could edit directly, so a locked copy keeps its own threshold.
  const { image_path: _img2, low_stock_threshold: threshold, ...uniform } = changes;
  void _img2;
  const groups: { ids: string[]; fields: Record<string, unknown> }[] = [];
  const mainFields = { ...uniform, ...(photoRows.length === targets.length && "image_path" in changes
    ? { image_path: changes.image_path } : {}) };
  if (Object.keys(mainFields).length) groups.push({ ids: targetIds, fields: mainFields });
  if (threshold !== undefined) {
    let thresholdIds = targetIds;
    if (profile?.role !== "owner") {
      const { data: stores, error: storesError } = await supabase.from("stores")
        .select("id, inventory_locked_at").in("id", [...new Set(targets.map((r) => r.store_id))]);
      if (storesError) return { ok: false, error: friendlyError(storesError, tr) };
      const unlocked = new Set((stores ?? [])
        .filter((s) => s.inventory_locked_at === null).map((s) => s.id as string));
      thresholdIds = targets.filter((r) => unlocked.has(r.store_id)).map((r) => r.id);
    }
    if (thresholdIds.length) groups.push({ ids: thresholdIds, fields: { low_stock_threshold: threshold } });
  }
  if (photoRows.length && photoRows.length !== targets.length) {
    groups.push({ ids: photoRows.map((r) => r.id), fields: { image_path: changes.image_path } });
  }
  let appliedAny = false;
  for (const g of groups) {
    const r = await updateGroup(supabase, g.ids, g.fields);
    if (r.error || r.touched !== g.ids.length) {
      if (appliedAny) return { ok: false, error: tr("errors.partialSave") };
      return { ok: false, error: r.error ? friendlyError(r.error as never, tr) : tr("errors.UPDATE_NO_ROW") };
    }
    appliedAny = true;
  }
  revalidateInventory();
  return { ok: true, message: tr("toasts.productUpdated") };
}

async function addStockImpl(input: { itemId: string; quantity: number; requestId?: string }): Promise<ActionResult<number>> {
  const tr = await getTr();
  const parsed = z.object({ itemId: uuid, quantity: qty, requestId: uuid.optional() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: validationMessage(parsed.error, tr) };
  const supabase = await createClient();
  // One request id per add-stock intent (migration 38): retrying after a
  // lost response returns the first result instead of adding twice.
  let { data, error } = parsed.data.requestId
    ? await supabase.rpc("add_stock_once", {
        p_request_id: parsed.data.requestId, p_item_id: parsed.data.itemId, p_qty: parsed.data.quantity,
      })
    : await supabase.rpc("add_stock", { p_item_id: parsed.data.itemId, p_qty: parsed.data.quantity });
  if (parsed.data.requestId && rpcMissing(error)) {
    ({ data, error } = await supabase.rpc("add_stock", { p_item_id: parsed.data.itemId, p_qty: parsed.data.quantity }));
  }
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidateInventory();
  return { ok: true, data: data as number, message: tr("toasts.stockAdded", { count: parsed.data.quantity }) };
}

async function removeStockImpl(input: { itemId: string; quantity: number; reason?: string }): Promise<ActionResult> {
  const tr = await getTr();
  const parsed = z.object({ itemId: uuid, quantity: qty, reason: z.string().max(500, "validation.fieldTooLong").optional() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: validationMessage(parsed.error, tr) };
  const supabase = await createClient();
  const { data: item } = await supabase.from("items").select("store_id, quantity").eq("id", parsed.data.itemId).single();
  if (!item) return { ok: false, error: tr("errors.ITEM_NOT_FOUND") };
  // Can't remove more than what's there (it may have just been sold).
  if (parsed.data.quantity > item.quantity) {
    return { ok: false, error: tr("errors.removeTooMany", { count: item.quantity }) };
  }

  if (await canEditDirectly(item.store_id)) {
    const { error } = await supabase.rpc("remove_stock", { p_item_id: parsed.data.itemId, p_qty: parsed.data.quantity });
    if (error?.message?.includes("OUT_OF_STOCK")) {
      const { data: now } = await supabase.from("items").select("quantity").eq("id", parsed.data.itemId).single();
      return { ok: false, error: tr("errors.removeTooMany", { count: now?.quantity ?? 0 }) };
    }
    if (error) return { ok: false, error: friendlyError(error, tr) };
    revalidateInventory();
    return { ok: true, message: tr("toasts.stockRemoved", { count: parsed.data.quantity }) };
  }
  const { error } = await supabase.rpc("request_approval", {
    p_kind: "edit_item", p_target_id: parsed.data.itemId, p_reason: parsed.data.reason ?? null,
    p_changes: { quantity_delta: -parsed.data.quantity },
  });
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidatePath("/approvals");
  return { ok: true, message: tr("toasts.removalRequested") };
}

/** Exact live rows a removal scope covers (REQ-3). */
async function resolveRemoveTargets(
  supabase: Supabase, item: ItemRow, scope: RemoveScope,
): Promise<{ targets: ItemRow[]; error: unknown }> {
  let targets: ItemRow[] = [item];
  if (scope === "product-store" || scope === "product-everywhere") {
    const storeRes = await fetchRowsByNames(supabase, [item.store_id], [item.name]);
    if (storeRes.error) return { targets: [], error: storeRes.error };
    targets = storeRes.rows.filter((r) => normIdentity(r.name) === normIdentity(item.name));
    if (!targets.some((r) => r.id === item.id)) targets.push(item);
  }
  if (scope === "variation-everywhere" || scope === "product-everywhere") {
    const copiesRes = await fetchCatalogCopies(supabase, targets);
    if (copiesRes.error) return { targets: [], error: copiesRes.error };
    const byId = new Map([...targets, ...copiesRes.rows.filter((r) => !r.archived)]
      .map((r) => [r.id, r]));
    targets = [...byId.values()];
    if (!targets.some((r) => r.catalog_id)) {
      // No catalog link (older rows): same name across visible stores.
      const { stores } = await visibleStores(supabase);
      const allRes = await fetchRowsByNames(supabase, stores.map((st) => st.id), [item.name]);
      if (!allRes.error) {
        const extra = allRes.rows.filter((r) => normIdentity(r.name) === normIdentity(item.name)
          && (scope === "product-everywhere"
            || (normIdentity(r.size) === normIdentity(item.size)
              && normIdentity(r.color) === normIdentity(item.color))));
        targets = [...new Map([...targets, ...extra].map((r) => [r.id, r])).values()];
      }
    }
  }
  return { targets, error: null };
}

/** Counts/units per removal scope, for an exact confirmation (REQ-3). */
async function removeScopePreviewImpl(itemId: string): Promise<ActionResult<RemovePreview>> {
  const tr = await getTr();
  if (!uuid.safeParse(itemId).success) return { ok: false, error: tr("errors.invalidItem") };
  const supabase = await createClient();
  const { row: item, error: itemError } = await fetchItemRow(supabase, itemId);
  if (itemError) return { ok: false, error: friendlyError(itemError, tr) };
  if (!item) return { ok: false, error: tr("errors.ITEM_NOT_FOUND") };
  const scopes = {} as RemovePreview["scopes"];
  for (const scope of ["variation-store", "product-store", "variation-everywhere", "product-everywhere"] as RemoveScope[]) {
    const { targets, error } = await resolveRemoveTargets(supabase, item, scope);
    if (error) return { ok: false, error: friendlyError(error as never, tr) };
    scopes[scope] = {
      count: targets.length,
      units: targets.reduce((n, r) => n + (r.quantity ?? 0), 0),
    };
  }
  return {
    ok: true,
    data: { storeName: (await storeNameOf(supabase, item.store_id)) ?? "", scopes },
  };
}

/**
 * Remove from store (REQ-3). Scopes: this variation / whole product,
 * this store / every store. Owner applies at once and gets the exact
 * removed ids back for the undo toast. Employee files one approval
 * request carrying the scope; the owner approving applies that scope.
 * Rows are archived, never deleted: sales history and stock stay.
 */
async function removeItemImpl(input: {
  itemId: string; reason?: string; scope?: RemoveScope;
}): Promise<ActionResult<RemoveResult>> {
  const tr = await getTr();
  const parsed = z.object({
    itemId: uuid, reason: z.string().max(500, "validation.fieldTooLong").optional(),
    scope: z.enum(["variation-store", "product-store", "variation-everywhere", "product-everywhere"]).optional(),
  }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("errors.invalidItem") };
  const scope = parsed.data.scope ?? "variation-store";
  const profile = await getCurrentProfile();
  const supabase = await createClient();
  const { row: item, error: itemError } = await fetchItemRow(supabase, parsed.data.itemId);
  if (itemError) return { ok: false, error: friendlyError(itemError, tr) };
  if (!item || item.archived) return { ok: false, error: tr("errors.UPDATE_NO_ROW") };

  if (profile?.role !== "owner") {
    // Scope rides in the approval changes (migration 39). Before it, a
    // wider scope would silently shrink to one variation: say so plainly.
    if (scope !== "variation-store" && item.alt_name === undefined) {
      return { ok: false, error: tr("errors.removeScopeUnavailable") };
    }
    const { error } = await supabase.rpc("request_approval", {
      p_kind: "archive_item", p_target_id: parsed.data.itemId,
      p_reason: parsed.data.reason ?? null,
      p_changes: scope === "variation-store" ? null : { scope },
    });
    if (error) return { ok: false, error: friendlyError(error, tr) };
    revalidatePath("/approvals");
    return {
      ok: true, data: { scope, removedIds: [], requested: true },
      message: tr("toasts.archiveRequested"),
    };
  }

  const { targets, error: resolveError } = await resolveRemoveTargets(supabase, item, scope);
  if (resolveError) return { ok: false, error: friendlyError(resolveError as never, tr) };
  const ids = targets.map((r) => r.id);
  const { data, error } = await supabase.from("items").update({ archived: true })
    .in("id", ids).eq("archived", false).select("id");
  if (error) return { ok: false, error: friendlyError(error, tr) };
  const removedIds = (data ?? []).map((r) => r.id as string);
  if (!removedIds.length) return { ok: false, error: tr("errors.UPDATE_NO_ROW") };
  revalidateInventory();
  const store = await storeNameOf(supabase, item.store_id);
  return {
    ok: true, data: { scope, removedIds, requested: false },
    message: scope.endsWith("everywhere")
      ? tr("actions.removedEverywhere")
      : tr("actions.removedFromStore", { store: store ?? "" }),
  };
}

/**
 * Bring a removed variation back (owner only). The same row is
 * unarchived, so sales history, stock and barcode identity stay one
 * row. Shared fields sync from the current live catalog copy first, so
 * a restore never brings back stale name/price/photo/alt name.
 * Barcode now used by another item: plain choice (new code / cancel),
 * returned as code BARCODE_CLASH for the caller to offer.
 */
async function restoreItemImpl(
  itemId: string, opts?: { quantity?: number; newCode?: boolean },
): Promise<ActionResult> {
  const tr = await getTr();
  if (!uuid.safeParse(itemId).success) return { ok: false, error: tr("errors.invalidItem") };
  const profile = await getCurrentProfile();
  if (profile && profile.role !== "owner") return { ok: false, error: tr("errors.OWNER_ONLY") };
  const supabase = await createClient();
  const { row: item, error: itemError } = await fetchItemRow(supabase, itemId);
  if (itemError) return { ok: false, error: friendlyError(itemError, tr) };
  if (!item || !item.archived) return { ok: false, error: tr("errors.UPDATE_NO_ROW") };

  // Current shared values from a live catalog copy, when one exists.
  const copiesRes = await fetchCatalogCopies(supabase, [item]);
  const liveCopy = copiesRes.rows.find((r) => !r.archived);
  let shared: Record<string, unknown> = {};
  if (liveCopy) {
    const cols = "name, category, price_cents, cost_cents, brand, tags, image_path, alt_name, alt_lang, alt_source";
    let res = await supabase.from("items").select(cols).eq("id", liveCopy.id).maybeSingle();
    if (res.error && missingColumn(res.error)) {
      res = await supabase.from("items")
        .select("name, category, price_cents, cost_cents, brand, tags, image_path")
        .eq("id", liveCopy.id).maybeSingle() as never;
    }
    if (res.data) shared = res.data as Record<string, unknown>;
  }
  const name = typeof shared.name === "string" ? shared.name : item.name;
  const storeRes = await fetchRowsByNames(supabase, [item.store_id], [name]);
  if (storeRes.error) return { ok: false, error: friendlyError(storeRes.error, tr) };
  const clash = findEditClash(storeRes.rows, [{
    id: item.id, store_id: item.store_id, currentName: item.name, name,
    size: item.size ?? null, color: item.color ?? null, changed: true,
  }]);
  if (clash) return clashResult(supabase, tr, clash);

  const fields: Record<string, unknown> = { ...shared, archived: false };
  if (opts?.quantity !== undefined) {
    fields.quantity = Math.max(0, Math.min(100000, Math.floor(opts.quantity)));
  }
  if (item.sku) {
    const taken = await skuTaken(supabase, item.store_id, item.sku, item.id);
    if (taken.error) return { ok: false, error: friendlyError(taken.error as never, tr) };
    if (taken.row) {
      if (!opts?.newCode) {
        return { ok: false, error: tr("actions.barcodeClashRestore"), code: "BARCODE_CLASH" };
      }
      let code = newItemCode();
      for (let i = 0; i < 8; i++) {
        const t2 = await skuTaken(supabase, item.store_id, code, item.id);
        if (!t2.row) break;
        code = newItemCode();
      }
      fields.sku = code;
    }
  }
  let { data, error } = await supabase.from("items").update(fields)
    .eq("id", itemId).eq("archived", true).select("id");
  if (error && missingColumn(error)) {
    ({ data, error } = await supabase.from("items").update(stripAltFields(fields))
      .eq("id", itemId).eq("archived", true).select("id"));
  }
  if (error) return { ok: false, error: friendlyError(error, tr) };
  if (!data?.length) return { ok: false, error: tr("errors.UPDATE_NO_ROW") };
  revalidateInventory();
  return { ok: true, message: tr("toasts.itemRestored") };
}

/**
 * Other picked stores for a piece (REQ-2): a catalog listing at
 * quantity 0 with its own generated code, linked by catalog_id. The
 * physical piece and its quantity stay in the active store. Per-store
 * partial: a store the employee is not a member of, or a failed insert,
 * is reported by name and never blocks the piece itself. Safe to retry:
 * an existing listing for this catalog_id in that store is reused.
 */
async function pieceListings(
  supabase: Supabase, tr: Awaited<ReturnType<typeof getTr>>,
  v: { store_id: string; store_ids?: string[] },
  item: Item,
): Promise<{ data: Partial<PieceResult>; message: string }> {
  const others = [...new Set((v.store_ids ?? []).filter((id) => id !== v.store_id))];
  if (!others.length) return { data: {}, message: "" };
  const { stores: visible } = await visibleStores(supabase);
  const storeName = new Map(visible.map((st) => [st.id, st.name]));
  const perStore: StoreOutcome[] = [{
    storeId: v.store_id, storeName: storeName.get(v.store_id) ?? "", added: 1, skipped: [],
  }];
  const items: Item[] = [];
  let altUnavailable = false;
  const catalogId = item.catalog_id ?? null;
  for (const storeId of others) {
    const outcome: StoreOutcome = {
      storeId, storeName: storeName.get(storeId) ?? "", added: 0, skipped: [],
    };
    perStore.push(outcome);
    if (!storeName.has(storeId)) {
      outcome.failed = tr("stores.onlyYourStores");
      continue;
    }
    if (catalogId) {
      const { data: existing } = await supabase.from("items")
        .select("id").eq("store_id", storeId).eq("catalog_id", catalogId).maybeSingle();
      if (existing) { outcome.skipped.push(item.name); continue; }
    }
    // Title may already be used live in that store: number it there.
    let name = item.name;
    for (let n = 2; n < 50; n++) {
      const { data: clashRows } = await supabase.from("items").select("id")
        .eq("store_id", storeId).eq("archived", false)
        .ilike("name", ilikeExact(name)).limit(1);
      if (!clashRows?.length) break;
      name = `${item.name} #${n}`;
    }
    const row: Record<string, unknown> = {
      store_id: storeId, name, category: item.category,
      price_cents: item.price_cents, cost_cents: item.cost_cents,
      quantity: 0, low_stock_threshold: 0, image_path: item.image_path,
      ...(catalogId ? { catalog_id: catalogId } : {}),
      ...(item.alt_name ? {
        alt_name: item.alt_name, alt_lang: item.alt_lang ?? null, alt_source: item.alt_source ?? "manual",
      } : {}),
      ...(item.tags?.length ? { tags: item.tags } : {}),
      ...(item.brand ? { brand: item.brand } : {}),
    };
    const insertCols = ITEM_COLUMNS.replace(", stock_status", "");
    let res = await supabase.from("items").insert(row).select(insertCols).single();
    if (res.error && missingColumn(res.error)) {
      altUnavailable = altUnavailable || !!row.alt_name;
      res = await supabase.from("items").insert(stripAltFields(row))
        .select(stripAltColumns(insertCols)).single() as never;
    }
    if (res.error && missingColumn(res.error)) {
      const { catalog_id: _c, tags: _t, brand: _b, ...core } = stripAltFields(row);
      void _c; void _t; void _b;
      res = await supabase.from("items").insert(core)
        .select(stripOptionalColumns(insertCols)).single() as never;
    }
    if (res.error) {
      outcome.failed = friendlyError(res.error, tr);
      continue;
    }
    items.push(normalizeItem(res.data as unknown as Record<string, unknown>));
    outcome.added = 1;
  }
  const listed = perStore.filter((o) => o.added && o.storeId !== v.store_id)
    .map((o) => o.storeName);
  const failed = perStore.filter((o) => o.failed);
  return {
    data: { items, perStore, partial: failed.length > 0 || undefined, altUnavailable: altUnavailable || undefined },
    message: [
      listed.length ? tr("pieces.addedToStores", { stores: listed.join(", ") }) : "",
      ...failed.map((o) => tr("stores.outcomeFailed", { name: o.storeName || o.storeId, reason: o.failed })),
    ].filter(Boolean).join(" "),
  };
}

// Failures are recorded in the developer error log (see src/lib/error-log.ts).
/**
 * One unique piece (quick "Add pieces" screen). Without a title it's named
 * after its category and numbered: "Ring #12". Sold pieces don't raise
 * low-stock alerts (threshold 0).
 */
async function createPieceImpl(input: unknown): Promise<ActionResult<PieceResult>> {
  const tr = await getTr();
  const parsed = newPieceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: validationMessage(parsed.error, tr) };
  const v = parsed.data;
  if (badImage(v.image_path)) return { ok: false, error: tr("errors.invalidPhoto") };
  const supabase = await createClient();
  const category = v.category ? storedCategory(v.category) : null;
  // Retry of an add that already landed (same client row id): return the
  // same piece — never a second one named "… #2" (F-14).
  const fetchById = async () => {
    const cols = ITEM_COLUMNS.replace(", stock_status", "");
    let res = await supabase.from("items").select(cols).eq("id", v.id as string).maybeSingle();
    if (res.error && missingColumn(res.error)) {
      res = await supabase.from("items").select(stripAltColumns(cols)).eq("id", v.id as string).maybeSingle();
    }
    if (res.error && missingColumn(res.error)) {
      res = await supabase.from("items").select(stripOptionalColumns(cols)).eq("id", v.id as string).maybeSingle();
    }
    return res;
  };
  if (v.id) {
    const { data: existing, error: existingError } = await fetchById();
    if (existingError) return { ok: false, error: friendlyError(existingError, tr) };
    if (existing) {
      const item = normalizeItem(existing as unknown as Record<string, unknown>);
      const extra = await pieceListings(supabase, tr, v, item);
      return {
        ok: true,
        data: { id: item.id, name: item.name, sku: item.sku, item, ...extra.data },
        message: extra.message || tr("bulk.alreadySaved"),
      };
    }
  }

  // Next number for this store, paginated slim names only (BIN-02): the
  // old limit(5000) scan truncated at 1,000 and reused numbers.
  const highestNumber = async (pfx: string) => {
    const { rows, error } = await fetchAllPages<{ name: string }>((from, to) =>
      supabase.from("items").select("name").eq("store_id", v.store_id)
        .ilike("name", `${ilikeExact(pfx)}%`).order("name").order("id").range(from, to) as never);
    if (error) throw error;
    return Math.max(0, ...rows.map((r) => Number(r.name.slice(pfx.length)) || 0));
  };
  let name = v.title;
  let number = 0;
  let prefix = "";
  if (!name) {
    prefix = `${pieceWord(category, await getLang())} #`;
    try {
      number = (await highestNumber(prefix)) + 1;
    } catch (e) {
      return { ok: false, error: friendlyError(e as never, tr) };
    }
    name = `${prefix}${number}`;
  }
  if (v.sku) {
    const taken = await skuTaken(supabase, v.store_id, v.sku);
    if (taken.error) return { ok: false, error: friendlyError(taken.error as never, tr) };
    if (taken.row) return { ok: false, error: tr("scan.duplicateInStore", { code: v.sku }) };
  }
  const catalogId = crypto.randomUUID();
  const alt = v.alt_name !== undefined
    ? altFields(name, v.alt_name ?? "", await getLang()) : {};
  const row: Record<string, unknown> = {
    ...(v.id ? { id: v.id } : {}),
    store_id: v.store_id, name, category, price_cents: v.price_cents, cost_cents: v.cost_cents,
    ...(v.sku ? { sku: v.sku } : {}),
    quantity: v.quantity, low_stock_threshold: 0, image_path: v.image_path,
    catalog_id: catalogId, ...alt,
    ...(v.tags?.length ? { tags: v.tags } : {}),
    ...(v.location ? { location: v.location } : {}),
    ...(v.brand ? { brand: v.brand } : {}),
  };
  // Two people adding at once can pick the same number: take the next one.
  for (let attempt = 0; attempt < 8; attempt++) {
    const insertCols = ITEM_COLUMNS.replace(", stock_status", "");
    let { data, error } = await supabase.from("items").insert(row).select(insertCols).single();
    let altUnavailable = false;
    if (error && missingColumn(error)) {
      altUnavailable = !!row.alt_name;
      ({ data, error } = await supabase.from("items").insert(stripAltFields(row))
        .select(stripAltColumns(insertCols)).single());
    }
    if (error && missingColumn(error)) {
      const { catalog_id: _c, tags: _t, location: _l, brand: _b, ...core } = stripAltFields(row);
      void _c; void _t; void _l; void _b;
      ({ data, error } = await supabase.from("items").insert(core)
        .select(stripOptionalColumns(insertCols)).single());
    }
    if (!error) {
      const item = normalizeItem(data as unknown as Record<string, unknown>);
      const extra = await pieceListings(supabase, tr, v, item);
      revalidateInventory();
      return {
        ok: true,
        data: {
          id: item.id, name: item.name, sku: item.sku, item, ...extra.data,
          altUnavailable: altUnavailable || extra.data.altUnavailable || undefined,
        },
        message: [tr("pieces.added", { name: item.name }), extra.message,
          altUnavailable ? tr("altName.notSavedYet") : ""].filter(Boolean).join(" "),
      };
    }
    if (error.code !== "23505") return { ok: false, error: friendlyError(error, tr) };
    // Our own retry landed first: same client row id, return that piece.
    if (v.id) {
      const { data: existing } = await fetchById();
      if (existing) {
        const item = normalizeItem(existing as unknown as Record<string, unknown>);
        return { ok: true, data: { id: item.id, name: item.name, sku: item.sku, item }, message: tr("bulk.alreadySaved") };
      }
    }
    // A title already used in this store ("Wool coat"): one-of-a-kind pieces
    // can share one, so this one becomes "Wool coat #2".
    if (!prefix) {
      prefix = `${name} #`;
      try {
        number = Math.max(1, await highestNumber(prefix));
      } catch (e) {
        return { ok: false, error: friendlyError(e as never, tr) };
      }
    }
    number += 1;
    row.name = `${prefix}${number}`;
  }
  return { ok: false, error: tr("errors.generic") };
}

export const createPiece = logged("createPiece", createPieceImpl);
export const sellItem = logged("sellItem", sellItemImpl);
export const sellCart = logged("sellCart", sellCartImpl);
export const createItem = logged("createItem", createItemImpl);
export const createItems = logged("createItems", createItemsImpl);
export const createItemsBatch = logged("createItemsBatch", createItemsBatchImpl);
export const saveItemEdit = logged("saveItemEdit", saveItemEditImpl);
export const saveProductEdit = logged("saveProductEdit", saveProductEditImpl);
export const addStock = logged("addStock", addStockImpl);
export const removeStock = logged("removeStock", removeStockImpl);
export const removeItem = logged("removeItem", removeItemImpl);
export const removeScopePreview = logged("removeScopePreview", removeScopePreviewImpl);
export const restoreItem = logged("restoreItem", restoreItemImpl);
