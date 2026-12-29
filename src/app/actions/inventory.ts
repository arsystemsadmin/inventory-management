"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/auth";
import { friendlyError } from "@/lib/errors";
import type { ActionResult, AddVariationsResult, CartLineInput, CartResult, PaymentInput, SellResult } from "@/lib/types";
import { variantLabel } from "@/lib/format";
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
) {
  const { data } = await supabase.from("items").select("id, name, sku")
    .eq("store_id", storeId).eq("archived", false)
    .ilike("sku", sku.replace(/[%_\\]/g, "\\$&"));
  return (data ?? []).find((r) => r.id !== exceptId && (r.sku ?? "").trim().toLowerCase() === sku.trim().toLowerCase()) ?? null;
}

function revalidateInventory() {
  revalidatePath("/inventory");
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
  if (parsed.data.sku && await skuTaken(supabase, parsed.data.store_id, parsed.data.sku)) {
    return { ok: false, error: tr("scan.duplicateInStore", { code: parsed.data.sku }) };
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

/** Creates several variants (e.g. one per size) in a single insert, so it's all-or-nothing. */
async function createItemsImpl(input: unknown): Promise<ActionResult<AddVariationsResult>> {
  const tr = await getTr();
  const parsed = newItemsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: tr(parsed.error.issues[0].message) };
  if (parsed.data.some((r) => badImage(r.image_path) || badImage(r.variant_image_path) || badImage(r.variation_image_path))) {
    return { ok: false, error: tr("errors.invalidPhoto") };
  }
  const supabase = await createClient();

  // Skip size/color combinations the product already has (e.g. a retry after a
  // save that did go through) instead of failing the whole batch. Same rule as
  // the items_variant_unique index: store + name + size + color, case-insensitive.
  const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
  const keyOf = (r: { store_id: string; name: string; size?: string | null; color?: string | null }) =>
    [r.store_id, norm(r.name), norm(r.size), norm(r.color)].join("|");
  const storeIds = [...new Set(parsed.data.map((r) => r.store_id))];
  const { data: existing } = await supabase.from("items").select("store_id, name, size, color, sku")
    .in("store_id", storeIds).eq("archived", false);
  const taken = new Set((existing ?? []).map(keyOf));
  const fresh = parsed.data.filter((r) => !taken.has(keyOf(r)));
  const skipped = parsed.data.filter((r) => taken.has(keyOf(r))).map((r) => variantLabel(r.size, r.color) || r.name);

  if (fresh.length === 0) {
    return { ok: false, error: tr("errors.allVariantsExist", { list: skipped.join(", ") }) };
  }
  // Adopted maker barcodes must be unique in the store, and within the
  // batch — never silently overwrite or share a code between variations.
  const takenSkus = new Set((existing ?? []).map((r) => `${r.store_id}|${norm(r.sku)}`).filter((k) => !k.endsWith("|")));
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
  const { data: elsewhere } = await supabase.from("items").select("*")
    .eq("archived", false).limit(5000);
  const catalogByKey = new Map<string, string>();
  for (const r of elsewhere ?? []) {
    const cid = (r as { catalog_id?: string | null }).catalog_id;
    if (cid) catalogByKey.set([norm(r.name), norm(r.size), norm(r.color)].join("|"), cid);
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
  let { error } = await supabase.from("items").insert(rows);
  // Before migration 34 there is no catalog_id column: insert without it.
  if (error && (error.code === "PGRST204" || error.code === "42703")) {
    ({ error } = await supabase.from("items").insert(rows.map((r) => { const { catalog_id: _c, ...rest } = r; void _c; return rest; })));
  }
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidateInventory();
  return {
    ok: true,
    data: { added: fresh.length, skipped },
    message: skipped.length
      ? tr("toasts.addedSomeSkipped", { count: fresh.length, list: skipped.join(", ") })
      : tr("toasts.itemsAdded", { count: fresh.length }),
  };
}

async function saveItemEditImpl(input: { itemId: string; changes: unknown; reason?: string }): Promise<ActionResult<"applied" | "requested">> {
  const tr = await getTr();
  const id = uuid.safeParse(input.itemId);
  const changes = itemFields.partial().safeParse(input.changes);
  if (!id.success || !changes.success) return { ok: false, error: changes.error?.issues[0].message ?? tr("errors.invalidItem") };
  const { image_path, variant_image_path, variation_image_path, tags, location, brand, ...rest } = changes.data;
  const diff = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
  const raw = input.changes as object;
  const photo: { image_path?: string | null; variant_image_path?: string | null; variation_image_path?: string | null } = {};
  if ("image_path" in raw) photo.image_path = image_path ?? null;
  if ("variant_image_path" in raw) photo.variant_image_path = variant_image_path ?? null;
  if ("variation_image_path" in raw) photo.variation_image_path = variation_image_path ?? null;
  // Tags don't change stock or price either: applied directly, like photos.
  if (tags !== undefined) (photo as Record<string, unknown>).tags = tags;
  // So is moving a piece to another rack.
  if (location !== undefined) (photo as Record<string, unknown>).location = location;
  // And its brand.
  if (brand !== undefined) (photo as Record<string, unknown>).brand = brand;
  const imageChanged = Object.keys(photo).length > 0;
  if (Object.keys(diff).length === 0 && !imageChanged) return { ok: false, error: tr("errors.NO_CHANGES") };
  if (badImage(photo.image_path) || badImage(photo.variant_image_path) || badImage(photo.variation_image_path)) {
    return { ok: false, error: tr("errors.invalidPhoto") };
  }

  const supabase = await createClient();
  const { data: itemRow } = await supabase.from("items").select("*").eq("id", id.data).single();
  const item = itemRow as { store_id: string; catalog_id?: string | null } | null;
  if (!item) return { ok: false, error: tr("errors.ITEM_NOT_FOUND") };
  if (typeof diff.sku === "string" && diff.sku.trim()
    && await skuTaken(supabase, item.store_id, diff.sku, id.data)) {
    return { ok: false, error: tr("scan.duplicateInStore", { code: diff.sku.trim() }) };
  }

  // Shared product info follows the catalog copies in other stores;
  // quantity, size, color, SKU and rack stay per store.
  const SHARED = ["name", "category", "price_cents", "cost_cents", "brand"];
  const propagate = async (fields: Record<string, unknown>) => {
    if (!item?.catalog_id || !Object.keys(fields).length) return;
    await supabase.from("items").update(fields)
      .eq("catalog_id", item.catalog_id).neq("id", id.data).eq("archived", false);
  };

  // Photos never need approval (they don't change stock or price).
  if (imageChanged) {
    const { error } = await supabase.from("items").update(photo).eq("id", id.data);
    if (!error) {
      const sharedPhoto = Object.fromEntries(Object.entries(photo)
        .filter(([k]) => ["image_path", "tags", "brand"].includes(k)));
      await propagate(sharedPhoto);
    }
    if (error) return { ok: false, error: friendlyError(error, tr) };
    if (Object.keys(diff).length === 0) {
      revalidateInventory();
      if (tags !== undefined && Object.keys(photo).length === 1) return { ok: true, data: "applied", message: tr("tags.saved") };
      if (location !== undefined && Object.keys(photo).length === 1) return { ok: true, data: "applied", message: tr("pieces.locationSaved") };
      if (!["image_path", "variant_image_path", "variation_image_path"].some((k) => k in photo)) {
        return { ok: true, data: "applied", message: tr("toasts.itemUpdated") };
      }
      const added = [photo.image_path, photo.variant_image_path, photo.variation_image_path].some(Boolean);
      return { ok: true, data: "applied", message: added ? tr("toasts.photoUpdated") : tr("toasts.photoRemoved") };
    }
  }

  if (await canEditDirectly(item.store_id)) {
    const { error } = await supabase.from("items").update(diff).eq("id", id.data);
    if (error) return { ok: false, error: friendlyError(error, tr) };
    await propagate(Object.fromEntries(Object.entries(diff).filter(([k]) => SHARED.includes(k))));
    revalidateInventory();
    return { ok: true, data: "applied", message: tr("toasts.itemUpdated") };
  }
  const { error } = await supabase.rpc("request_approval", {
    p_kind: "edit_item", p_target_id: id.data, p_reason: input.reason ?? null, p_changes: diff,
  });
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidatePath("/approvals");
  return { ok: true, data: "requested", message: tr("toasts.editRequested") };
}

/**
 * Edits a whole product: applies the same changes (name, category, photo,
 * price…) to every variation. Each variation goes through saveItemEdit, so
 * setup-lock approval rules apply exactly as for single edits.
 *
 * Photo scope: with photoScope "product" the new product photo is saved on
 * the one variation the product photo is read from (photoItemId), so each
 * variation keeps its own photo. "all" (the default) writes it everywhere.
 */
async function saveProductEditImpl(input: {
  storeId: string; name: string; changes: unknown; reason?: string;
  photoScope?: "product" | "all"; photoItemId?: string;
}): Promise<ActionResult> {
  const tr = await getTr();
  const parsed = z.object({ storeId: uuid, name: z.string().trim().min(1).max(200) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("errors.invalidProduct") };
  const supabase = await createClient();
  const { data } = await supabase.from("items").select("*").eq("archived", false).limit(5000);
  const all = (data ?? []) as { id: string; name: string; store_id: string; catalog_id?: string | null }[];
  const here = all.filter((r) => r.store_id === parsed.data.storeId
    && r.name.trim().toLowerCase() === parsed.data.name.toLowerCase());
  const catalogIds = new Set(here.map((r) => r.catalog_id).filter(Boolean));
  // The product in every store: catalog copies elsewhere come along, so a
  // price/name/photo edit lands everywhere at once. Quantities stay put.
  const ids = all.filter((r) => here.some((h) => h.id === r.id)
    || (r.catalog_id && catalogIds.has(r.catalog_id))).map((r) => r.id);
  if (!ids.length) return { ok: false, error: tr("errors.productNotFound") };
  const changes = (input.changes ?? {}) as Record<string, unknown>;
  const productPhotoOnly = input.photoScope === "product" && "image_path" in changes
    && !!input.photoItemId && ids.includes(input.photoItemId);
  let requested = false;
  for (const itemId of ids) {
    // Product-photo-only: every other variation keeps its own photo.
    const rest = { ...changes }; delete rest.image_path;
    const itemChanges = productPhotoOnly && itemId !== input.photoItemId ? rest : changes;
    if (!Object.keys(itemChanges).length) continue;
    const res = await saveItemEditImpl({ itemId, changes: itemChanges, reason: input.reason });
    if (!res.ok) return res;
    if (res.data === "requested") requested = true;
  }
  return { ok: true, message: requested ? tr("toasts.changesRequested") : tr("toasts.productUpdated") };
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
    const { error } = await supabase.from("items").update({ archived: true }).eq("id", parsed.data.itemId);
    if (error) return { ok: false, error: friendlyError(error, tr) };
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
  const { error } = await supabase.from("items").update({ archived: false }).eq("id", itemId);
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidateInventory();
  return { ok: true, message: tr("toasts.itemRestored") };
}

// Failures are recorded in the developer error log (see src/lib/error-log.ts).
/**
 * One unique piece (quick "Add pieces" screen). Without a title it's named
 * after its category and numbered: "Ring #12". Sold pieces don't raise
 * low-stock alerts (threshold 0).
 */
async function createPieceImpl(input: unknown): Promise<ActionResult<{ id: string; name: string; sku: string | null }>> {
  const tr = await getTr();
  const parsed = newPieceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: tr(parsed.error.issues[0].message) };
  const v = parsed.data;
  if (badImage(v.image_path)) return { ok: false, error: tr("errors.invalidPhoto") };
  const supabase = await createClient();
  const category = v.category ? storedCategory(v.category) : null;

  let name = v.title;
  let number = 0;
  let prefix = "";
  if (!name) {
    prefix = `${pieceWord(category, await getLang())} #`;
    const { data: same } = await supabase.from("items").select("name")
      .ilike("name", `${prefix.replace(/[%_\\]/g, "\\$&")}%`).limit(5000);
    number = Math.max(0, ...(same ?? []).map((r) => Number(r.name.slice(prefix.length)) || 0)) + 1;
    name = `${prefix}${number}`;
  }
  if (v.sku && await skuTaken(supabase, v.store_id, v.sku)) {
    return { ok: false, error: tr("scan.duplicateInStore", { code: v.sku }) };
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
    const { data, error } = await supabase.from("items").insert(row).select("id, name, sku").single();
    if (!error) {
      revalidateInventory();
      return { ok: true, data: data!, message: tr("pieces.added", { name: data!.name }) };
    }
    if (error.code !== "23505") return { ok: false, error: friendlyError(error, tr) };
    // A title already used in this store ("Wool coat"): one-of-a-kind pieces
    // can share one, so this one becomes "Wool coat #2".
    if (!prefix) {
      prefix = `${name} #`;
      const { data: same } = await supabase.from("items").select("name").eq("store_id", v.store_id)
        .ilike("name", `${prefix.replace(/[%_\\]/g, "\\$&")}%`).limit(5000);
      number = Math.max(1, ...(same ?? []).map((r) => Number(r.name.slice(prefix.length)) || 0));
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
export const saveItemEdit = logged("saveItemEdit", saveItemEditImpl);
export const saveProductEdit = logged("saveProductEdit", saveProductEditImpl);
export const addStock = logged("addStock", addStockImpl);
export const removeStock = logged("removeStock", removeStockImpl);
export const removeItem = logged("removeItem", removeItemImpl);
export const restoreItem = logged("restoreItem", restoreItemImpl);
