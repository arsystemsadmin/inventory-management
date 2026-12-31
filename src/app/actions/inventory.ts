"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/auth";
import { friendlyError } from "@/lib/errors";
import type { ActionResult, AddVariationsResult, CartLineInput, CartResult, CreateCardResult, CreateItemsBatchResult, Item, PaymentInput, SellResult } from "@/lib/types";
import {
  dedupeCreateRows, fetchAllPages, ilikeExact, ITEM_COLUMNS, missingColumn, normalizeItem, variantKeyOf,
} from "@/lib/catalog";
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
type ItemRow = ClashRow & { sku?: string | null };
const CLASH_COLS = "id, store_id, name, size, color, archived, catalog_id";
const CLASH_COLS_CORE = "id, store_id, name, size, color, archived";

/**
 * Non-archived rows with the given product names in the given stores,
 * slim columns, paginated (BIN-02/13). Rename pre-flight only ever needs
 * rows carrying the current or target name — never a whole-store scan,
 * which also truncated past 1,000 rows and missed clashes.
 */
async function fetchRowsByNames(supabase: Supabase, storeIds: string[], names: string[]) {
  const stores = [...new Set(storeIds)];
  const uniqueNames = [...new Map(names.map((n) => [n.trim().toLowerCase(), n.trim()])).values()].filter(Boolean);
  const load = (columns: string) => Promise.all(uniqueNames.map((name) =>
    fetchAllPages<ItemRow>((from, to) => supabase.from("items").select(columns)
      .in("store_id", stores).eq("archived", false).ilike("name", ilikeExact(name))
      .order("name").order("id").range(from, to) as never)));
  let pages = await load(CLASH_COLS);
  if (pages.some((p) => p.error && missingColumn(p.error))) pages = await load(CLASH_COLS_CORE);
  const error = pages.find((p) => p.error)?.error ?? null;
  const byId = new Map(pages.flatMap((p) => p.rows).map((r) => [r.id, r]));
  return { rows: [...byId.values()], error };
}

/** Catalog copies of the given rows (other stores), by catalog_id. */
async function fetchCatalogCopies(supabase: Supabase, rows: ItemRow[]) {
  const catalogIds = [...new Set(rows.map((r) => r.catalog_id).filter(Boolean))] as string[];
  if (!catalogIds.length) return { rows: [] as ItemRow[], error: null as unknown };
  const { rows: copies, error } = await fetchAllPages<ItemRow>((from, to) =>
    supabase.from("items").select(CLASH_COLS)
      .in("catalog_id", catalogIds).eq("archived", false)
      .order("name").order("id").range(from, to) as never);
  // Before migration 34 there is no catalog_id column and nothing to copy to.
  if (error && missingColumn(error)) return { rows: [] as ItemRow[], error: null as unknown };
  const own = new Set(rows.map((r) => r.id));
  return { rows: copies.filter((r) => !own.has(r.id)), error: error as unknown };
}

/** One item row, slim columns (catalog_id included when the column exists). */
async function fetchItemRow(supabase: Supabase, id: string) {
  const cols = "id, store_id, name, size, color, archived, catalog_id";
  let res = await supabase.from("items").select(cols).eq("id", id).maybeSingle();
  if (res.error && missingColumn(res.error)) {
    res = await supabase.from("items").select(CLASH_COLS_CORE).eq("id", id).maybeSingle();
  }
  return { row: (res.data ?? null) as ItemRow | null, error: res.error };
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
  itemId: string; quantity: number; payment?: PaymentInput; proofPath?: string | null;
}): Promise<ActionResult<SellResult>> {
  const tr = await getTr();
  const parsed = z.object({ itemId: uuid, quantity: qty, payment: paymentSchema.optional(), proofPath: proofSchema }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr(parsed.error.issues[0].message) };
  const payment = parsed.data.payment ?? { method: "cash" as const };
  const proof = parsed.data.proofPath ?? null;
  const supabase = await createClient();
  const base = {
    p_item_id: parsed.data.itemId, p_qty: parsed.data.quantity,
    p_payment_method: payment.method, p_cash_cents: payment.method === "split" ? payment.cash_cents ?? null : null,
  };
  let { data, error } = await supabase.rpc("sell_item", {
    ...base, p_payment_other: payment.method === "other" ? payment.other_name ?? null : null, p_proof_path: proof,
  });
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
async function sellCartImpl(input: { lines: CartLineInput[]; payment: PaymentInput; proofPath?: string | null }): Promise<ActionResult<CartResult>> {
  const tr = await getTr();
  const parsed = cartSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: tr(parsed.error.issues[0].message) };
  const { lines, payment } = parsed.data;
  const proof = parsed.data.proofPath ?? null;
  const supabase = await createClient();
  const base = {
    p_lines: lines.map((l) => ({ item_id: l.itemId, quantity: l.quantity })),
    p_payment_method: payment.method,
    p_cash_cents: payment.method === "split" ? payment.cash_cents ?? null : null,
  };
  let { data, error } = await supabase.rpc("sell_cart", {
    ...base, p_payment_other: payment.method === "other" ? payment.other_name ?? null : null, p_proof_path: proof,
  });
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
  if (!parsed.success) return { ok: false, error: tr(parsed.error.issues[0].message) };
  if (badImage(parsed.data.image_path) || badImage(parsed.data.variant_image_path) || badImage(parsed.data.variation_image_path)) {
    return { ok: false, error: tr("errors.invalidPhoto") };
  }
  const supabase = await createClient();
  if (parsed.data.sku) {
    const taken = await skuTaken(supabase, parsed.data.store_id, parsed.data.sku);
    if (taken.error) return { ok: false, error: friendlyError(taken.error as never, tr) };
    if (taken.row) return { ok: false, error: tr("scan.duplicateInStore", { code: parsed.data.sku }) };
  }
  // business_id is filled by trigger from the store; RLS checks membership.
  const { variation_image_path, tags, location, ...row } = parsed.data;
  // Optional columns only when set, so inserts work before their migrations.
  const insertRow: Record<string, unknown> = {
    ...row, ...(variation_image_path ? { variation_image_path } : {}), ...(tags?.length ? { tags } : {}),
    ...(location ? { location } : {}), ...(row.brand ? {} : { brand: undefined }),
  };
  const { error } = await supabase.from("items").insert(insertRow);
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidateInventory();
  return { ok: true, message: tr("toasts.itemAdded") };
}

/**
 * Creates several variants (e.g. one per size) in a single insert, so it's
 * all-or-nothing. Checks are targeted lookups, never table scans
 * (BIN-02/13): one slim paginated query per product name covers the
 * already-exists skip, the barcode clash and the catalog_id reuse across
 * stores. Duplicate variations inside the batch merge (BIN-06). Returns
 * the inserted rows so callers merge them into catalog state (BIN-04).
 */
async function createItemsCore(
  supabase: Supabase, tr: Awaited<ReturnType<typeof getTr>>, input: unknown,
): Promise<CreateCardResult> {
  const parsed = newItemsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: tr(parsed.error.issues[0].message) };
  if (parsed.data.some((r) => badImage(r.image_path) || badImage(r.variant_image_path) || badImage(r.variation_image_path))) {
    return { ok: false, error: tr("errors.invalidPhoto") };
  }
  const deduped = dedupeCreateRows(parsed.data);
  if (deduped.skuClash) return { ok: false, error: tr("scan.duplicateInStore", { code: deduped.skuClash }) };
  const wanted = deduped.rows;

  // Skip size/color combinations the product already has (e.g. a retry after a
  // save that did go through) instead of failing the whole batch. Same rule as
  // the items_variant_unique index: store + name + size + color, case-insensitive.
  const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
  const names = [...new Map(wanted.map((r) => [norm(r.name), r.name.trim()])).values()];
  type ExistingRow = { store_id: string; name: string; size: string | null; color: string | null; sku: string | null; catalog_id?: string | null };
  const loadExisting = (columns: string) => Promise.all(names.map((name) =>
    fetchAllPages<ExistingRow>((from, to) => supabase.from("items").select(columns)
      .eq("archived", false).ilike("name", ilikeExact(name))
      .order("name").order("id").range(from, to) as never)));
  let pages = await loadExisting("store_id, name, size, color, sku, catalog_id");
  if (pages.some((pg) => pg.error && missingColumn(pg.error))) {
    pages = await loadExisting("store_id, name, size, color, sku");
  }
  const lookupError = pages.find((pg) => pg.error)?.error;
  if (lookupError) return { ok: false, error: friendlyError(lookupError as never, tr) };
  const existing = pages.flatMap((pg) => pg.rows)
    .filter((r) => names.some((n) => norm(n) === norm(r.name)));
  const taken = new Set(existing.map(variantKeyOf));
  const fresh = wanted.filter((r) => !taken.has(variantKeyOf(r)));
  const skipped = wanted.filter((r) => taken.has(variantKeyOf(r)))
    .map((r) => variantLabel(r.size, r.color) || r.name);
  if (fresh.length === 0) {
    return { ok: false, error: tr("errors.allVariantsExist", { list: skipped.join(", ") }) };
  }
  // Adopted maker barcodes must be unique in the store, and within the
  // batch — never silently overwrite or share a code between variations.
  // The name lookup above only sees codes on same-name rows, so check the
  // codes themselves with a targeted in(sku) lookup per store.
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
  for (const r of fresh) {
    if (!r.sku) continue;
    const k = `${r.store_id}|${norm(r.sku)}`;
    if (takenSkus.has(k)) return { ok: false, error: tr("scan.duplicateInStore", { code: r.sku }) };
    takenSkus.add(k);
  }
  // Only send the variation photo when set, so inserts work even before the
  // variation_image_path column exists (migration 20261120000010).
  // Same variation in several stores = one catalog product: rows sharing
  // name+size+color share a catalog_id, so edits propagate and each store
  // keeps only its own quantity. Reuse an existing catalog_id when the
  // variation already exists in another store.
  const catalogByKey = new Map<string, string>();
  for (const r of existing) {
    if (r.catalog_id) catalogByKey.set([norm(r.name), norm(r.size), norm(r.color)].join("|"), r.catalog_id);
  }
  const rows: Record<string, unknown>[] = fresh.map(({ variation_image_path, tags, location, ...r }) => {
    const k = [norm(r.name), norm(r.size), norm(r.color)].join("|");
    if (!catalogByKey.has(k)) catalogByKey.set(k, crypto.randomUUID());
    return {
      ...r, catalog_id: r.catalog_id ?? catalogByKey.get(k),
      ...(variation_image_path ? { variation_image_path } : {}), ...(tags?.length ? { tags } : {}),
      ...(location ? { location } : {}), ...(r.brand ? {} : { brand: undefined }),
    };
  });
  const insertCols = ITEM_COLUMNS.replace(", stock_status", "");
  let res = await supabase.from("items").insert(rows).select(insertCols);
  // Before migration 34 there is no catalog_id column: insert without it.
  if (res.error && missingColumn(res.error)) {
    const coreCols = insertCols.replace(", tags, location, brand, catalog_id", "");
    res = await supabase.from("items")
      .insert(rows.map((r) => { const { catalog_id: _c, ...rest } = r; void _c; return rest; }))
      .select(coreCols);
  }
  if (res.error) return { ok: false, error: friendlyError(res.error, tr) };
  const items = ((res.data ?? []) as unknown as Record<string, unknown>[]).map(normalizeItem) as Item[];
  return { ok: true, added: fresh.length, skipped, items };
}

async function createItemsImpl(input: unknown): Promise<ActionResult<AddVariationsResult>> {
  const tr = await getTr();
  const supabase = await createClient();
  const result = await createItemsCore(supabase, tr, input);
  if (!result.ok) return result;
  revalidateInventory();
  return {
    ok: true,
    data: { added: result.added, skipped: result.skipped, items: result.items },
    message: result.skipped.length
      ? tr("toasts.addedSomeSkipped", { count: result.added, list: result.skipped.join(", ") })
      : tr("toasts.itemsAdded", { count: result.added }),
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
    return { ok: false, error: changes.error ? tr(changes.error.issues[0].message) : tr("errors.invalidItem") };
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

  const copiesRes = await fetchCatalogCopies(supabase, [item]);
  if (copiesRes.error) return { ok: false, error: friendlyError(copiesRes.error as never, tr) };
  const copies = copiesRes.rows;

  // Whole-product rename: sibling variations in this store and their copies.
  let nameRows: ItemRow[] = [item, ...copies];
  if (input.renameProduct && typeof approvalDiff.name === "string") {
    const storeRes = await fetchRowsByNames(supabase, [item.store_id], [item.name]);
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
    const targets: EditTarget[] = nameRows.map((r) => r.id === item.id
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
  const sharedIds = [item, ...copies].map((r) => r.id);
  const nameIds = nameRows.map((r) => r.id);
  const groups: { ids: string[]; fields: Record<string, unknown> }[] = [];
  if (Object.keys(ownDiff).length) groups.push({ ids: [item.id], fields: ownDiff });
  if ("name" in approvalDiff && nameIds.length === sharedIds.length) {
    // Name travels with the other shared fields in one atomic statement.
    groups.push({ ids: sharedIds, fields: { ...sharedDiff, name: approvalDiff.name } });
  } else {
    if (Object.keys(sharedDiff).length) groups.push({ ids: sharedIds, fields: sharedDiff });
    if ("name" in approvalDiff) groups.push({ ids: nameIds, fields: { name: approvalDiff.name } });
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
    storeId: uuid, name: z.string().trim().min(1).max(200),
    itemIds: z.array(uuid).min(1).max(500).optional(),
  }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("errors.invalidProduct") };
  const parsedChanges = itemFields.partial().safeParse(input.changes ?? {});
  if (!parsedChanges.success) return { ok: false, error: tr(parsedChanges.error.issues[0].message) };
  const PRODUCT_FIELDS = ["name", "category", "image_path", "price_cents", "cost_cents", "low_stock_threshold", "brand", "tags"];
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
    let { data, error } = await supabase.from("items").select(CLASH_COLS)
      .in("id", parsed.data.itemIds).eq("archived", false);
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
  const copiesRes = await fetchCatalogCopies(supabase, origin);
  if (copiesRes.error) return { ok: false, error: friendlyError(copiesRes.error as never, tr) };
  const targets = [...origin, ...copiesRes.rows];
  const targetIds = targets.map((r) => r.id);

  // Pre-flight the rename across every affected store (BIN-01/08).
  if (typeof changes.name === "string") {
    const allRes = await fetchRowsByNames(supabase, targets.map((r) => r.store_id), [changes.name as string]);
    if (allRes.error) return { ok: false, error: friendlyError(allRes.error, tr) };
    const clash = findEditClash(allRes.rows, renameTargets(targets, changes.name));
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
      .select("item_id").in("item_id", targetIds).eq("kind", "edit_item").eq("status", "pending");
    if (pendingError) return { ok: false, error: friendlyError(pendingError, tr) };
    if (pending?.length) return { ok: false, error: tr("errors.REQUEST_ALREADY_PENDING") };
    let filed = 0;
    for (const itemId of targetIds) {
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

async function addStockImpl(input: { itemId: string; quantity: number }): Promise<ActionResult<number>> {
  const tr = await getTr();
  const parsed = z.object({ itemId: uuid, quantity: qty }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr(parsed.error.issues[0].message) };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("add_stock", { p_item_id: parsed.data.itemId, p_qty: parsed.data.quantity });
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidateInventory();
  return { ok: true, data: data as number, message: tr("toasts.stockAdded", { count: parsed.data.quantity }) };
}

async function removeStockImpl(input: { itemId: string; quantity: number; reason?: string }): Promise<ActionResult> {
  const tr = await getTr();
  const parsed = z.object({ itemId: uuid, quantity: qty, reason: z.string().max(500).optional() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr(parsed.error.issues[0].message) };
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

async function removeItemImpl(input: { itemId: string; reason?: string }): Promise<ActionResult> {
  const tr = await getTr();
  const parsed = z.object({ itemId: uuid, reason: z.string().max(500).optional() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("errors.invalidItem") };
  const profile = await getCurrentProfile();
  const supabase = await createClient();
  if (profile?.role === "owner") {
    const { data, error } = await supabase.from("items").update({ archived: true })
      .eq("id", parsed.data.itemId).eq("archived", false).select("id");
    if (error) return { ok: false, error: friendlyError(error, tr) };
    if (!data?.length) return { ok: false, error: tr("errors.UPDATE_NO_ROW") };
    revalidateInventory();
    return { ok: true, message: tr("toasts.itemRemoved") };
  }
  const { error } = await supabase.rpc("request_approval", {
    p_kind: "archive_item", p_target_id: parsed.data.itemId, p_reason: parsed.data.reason ?? null,
  });
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidatePath("/approvals");
  return { ok: true, message: tr("toasts.archiveRequested") };
}

async function restoreItemImpl(itemId: string): Promise<ActionResult> {
  const tr = await getTr();
  if (!uuid.safeParse(itemId).success) return { ok: false, error: tr("errors.invalidItem") };
  const supabase = await createClient();
  const { row: item, error: itemError } = await fetchItemRow(supabase, itemId);
  if (itemError) return { ok: false, error: friendlyError(itemError, tr) };
  if (!item || !item.archived) return { ok: false, error: tr("errors.UPDATE_NO_ROW") };
  // Restoring onto a variation that was recreated meanwhile would clash
  // with the unique index; reject cleanly instead (nothing changed).
  const storeRes = await fetchRowsByNames(supabase, [item.store_id], [item.name]);
  if (storeRes.error) return { ok: false, error: friendlyError(storeRes.error, tr) };
  const clash = findEditClash(storeRes.rows, [{
    id: item.id, store_id: item.store_id, currentName: item.name, name: item.name,
    size: item.size ?? null, color: item.color ?? null, changed: true,
  }]);
  if (clash) return clashResult(supabase, tr, clash);
  const { data, error } = await supabase.from("items").update({ archived: false })
    .eq("id", itemId).eq("archived", true).select("id");
  if (error) return { ok: false, error: friendlyError(error, tr) };
  if (!data?.length) return { ok: false, error: tr("errors.UPDATE_NO_ROW") };
  revalidateInventory();
  return { ok: true, message: tr("toasts.itemRestored") };
}

// Failures are recorded in the developer error log (see src/lib/error-log.ts).
/**
 * One unique piece (quick "Add pieces" screen). Without a title it's named
 * after its category and numbered: "Ring #12". Sold pieces don't raise
 * low-stock alerts (threshold 0).
 */
async function createPieceImpl(input: unknown): Promise<ActionResult<{ id: string; name: string; sku: string | null; item: Item }>> {
  const tr = await getTr();
  const parsed = newPieceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: tr(parsed.error.issues[0].message) };
  const v = parsed.data;
  if (badImage(v.image_path)) return { ok: false, error: tr("errors.invalidPhoto") };
  const supabase = await createClient();
  const category = v.category ? storedCategory(v.category) : null;

  // Next number for this store, paginated slim names only (BIN-02): the
  // old limit(5000) scan truncated at 1,000 and reused numbers.
  const highestNumber = async (pfx: string) => {
    const { rows } = await fetchAllPages<{ name: string }>((from, to) =>
      supabase.from("items").select("name").eq("store_id", v.store_id)
        .ilike("name", `${ilikeExact(pfx)}%`).order("name").order("id").range(from, to) as never);
    return Math.max(0, ...rows.map((r) => Number(r.name.slice(pfx.length)) || 0));
  };
  let name = v.title;
  let number = 0;
  let prefix = "";
  if (!name) {
    prefix = `${pieceWord(category, await getLang())} #`;
    number = (await highestNumber(prefix)) + 1;
    name = `${prefix}${number}`;
  }
  if (v.sku) {
    const taken = await skuTaken(supabase, v.store_id, v.sku);
    if (taken.error) return { ok: false, error: friendlyError(taken.error as never, tr) };
    if (taken.row) return { ok: false, error: tr("scan.duplicateInStore", { code: v.sku }) };
  }
  const row: Record<string, unknown> = {
    store_id: v.store_id, name, category, price_cents: v.price_cents, cost_cents: v.cost_cents,
    ...(v.sku ? { sku: v.sku } : {}),
    quantity: v.quantity, low_stock_threshold: 0, image_path: v.image_path,
    ...(v.tags?.length ? { tags: v.tags } : {}),
    ...(v.location ? { location: v.location } : {}),
    ...(v.brand ? { brand: v.brand } : {}),
  };
  // Two people adding at once can pick the same number: take the next one.
  for (let attempt = 0; attempt < 8; attempt++) {
    const insertCols = ITEM_COLUMNS.replace(", stock_status", "");
    let { data, error } = await supabase.from("items").insert(row).select(insertCols).single();
    if (error && missingColumn(error)) {
      ({ data, error } = await supabase.from("items").insert(row)
        .select(insertCols.replace(", tags, location, brand, catalog_id", "")).single());
    }
    if (!error) {
      revalidateInventory();
      const item = normalizeItem(data as unknown as Record<string, unknown>);
      return { ok: true, data: { id: item.id, name: item.name, sku: item.sku, item }, message: tr("pieces.added", { name: item.name }) };
    }
    if (error.code !== "23505") return { ok: false, error: friendlyError(error, tr) };
    // A title already used in this store ("Wool coat"): one-of-a-kind pieces
    // can share one, so this one becomes "Wool coat #2".
    if (!prefix) {
      prefix = `${name} #`;
      number = Math.max(1, await highestNumber(prefix));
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
export const restoreItem = logged("restoreItem", restoreItemImpl);
