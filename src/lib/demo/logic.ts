"use client";

/**
 * Browser copy of the database rules (RLS policies, triggers and functions in
 * supabase/migrations). Error codes match the SQL ones so friendlyError() maps
 * them to the same messages.
 */
import { stockStatus } from "@/lib/format";
import { findEditClash, normIdentity, type EditTarget } from "@/lib/rename-clash";
import type { CartResult, Item, PaymentInput, RemoveScope, SellResult } from "@/lib/types";
import { planStatus, planThatFits } from "@/lib/plans";
import {
  newId, type DemoApproval, type DemoItem, type DemoShift, type DemoState, type DemoStore, type DemoUser,
} from "./store";

export class DemoError extends Error {
  constructor(code: string, public details?: string) { super(code); }
}
const fail = (code: string, details?: string): never => { throw new DemoError(code, details); };
const nowIso = () => new Date().toISOString();

// ---------------------------------------------------------------- scoping ---

export function currentUser(s: DemoState, uid: string | null): DemoUser | null {
  const u = s.users.find((x) => x.id === uid);
  return u && u.active ? u : null;
}
export const isOwner = (u: DemoUser | null) => !!u && u.role === "owner";
export function isMember(s: DemoState, u: DemoUser, storeId: string) {
  return s.members.some((m) => m.store_id === storeId && m.profile_id === u.id && m.business_id === u.business_id);
}
export function canAccessStore(s: DemoState, u: DemoUser | null, storeId: string) {
  if (!u) return false;
  const store = s.stores.find((x) => x.id === storeId);
  return !!store && store.business_id === u.business_id && (isOwner(u) || isMember(s, u, storeId));
}
const requireUser = (s: DemoState, uid: string | null) => currentUser(s, uid) ?? fail("NOT_AUTHENTICATED");
const requireOwner = (s: DemoState, uid: string | null) => {
  const u = requireUser(s, uid);
  if (!isOwner(u)) fail("OWNER_ONLY");
  return u;
};

export function visibleStores(s: DemoState, u: DemoUser | null) {
  return u ? s.stores.filter((x) => canAccessStore(s, u, x.id)) : [];
}
export function withStatus(i: DemoItem): Item {
  // Older saved demos predate alt names: normalize to "column exists, empty".
  return {
    ...i, alt_name: i.alt_name ?? null, alt_lang: i.alt_lang ?? null,
    alt_source: i.alt_source ?? null,
    stock_status: stockStatus(i.quantity, i.low_stock_threshold),
  };
}
export function visibleItems(s: DemoState, u: DemoUser | null): Item[] {
  return u ? s.items.filter((i) => canAccessStore(s, u, i.store_id)).map(withStatus) : [];
}
export function visibleSales(s: DemoState, u: DemoUser | null) {
  return u ? s.sales.filter((x) => canAccessStore(s, u, x.store_id)) : [];
}
export function visibleShifts(s: DemoState, u: DemoUser | null) {
  if (!u) return [];
  return s.shifts.filter((t) => t.business_id === u.business_id && (isOwner(u) || t.profile_id === u.id));
}
export function visibleApprovals(s: DemoState, u: DemoUser | null) {
  if (!u) return [];
  return s.approvals.filter((r) => r.business_id === u.business_id && (isOwner(u) || r.requested_by === u.id));
}
export function visiblePeople(s: DemoState, u: DemoUser | null) {
  if (!u) return [];
  const myStores = new Set(s.members.filter((m) => m.profile_id === u.id).map((m) => m.store_id));
  return s.users.filter((p) => p.business_id === u.business_id && (
    isOwner(u) || p.id === u.id || s.members.some((m) => m.profile_id === p.id && myStores.has(m.store_id))
  ));
}
export function visiblePay(s: DemoState, u: DemoUser | null) {
  if (!u) return [];
  return s.pay.filter((p) => p.business_id === u.business_id && (isOwner(u) || p.profile_id === u.id));
}

// ---------------------------------------------------------- time helpers ---

export function shiftPay(t: DemoShift, now = Date.now()) {
  const end = t.clock_out ? Date.parse(t.clock_out) : now;
  const seconds = Math.max(0, (end - Date.parse(t.clock_in)) / 1000);
  return {
    is_open: t.clock_out === null,
    worked_minutes: Math.floor(seconds / 60),
    amount_cents: Math.round((seconds / 3600) * t.hourly_rate_cents_snapshot),
  };
}
/** Local midnight today / Monday this week (the demo uses the browser's timezone). */
export function periodStart(kind: "day" | "week", now = new Date()) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  if (kind === "week") d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

// --------------------------------------------------------- inventory ops ---

function moveStock(s: DemoState, item: DemoItem, delta: number, reason: "restock" | "edit" | "sale" | "void", actor: string, saleId: string | null = null) {
  item.quantity += delta;
  item.updated_at = nowIso();
  item.updated_by = actor;
  s.movements.push({
    id: newId(), business_id: item.business_id, store_id: item.store_id, item_id: item.id, delta,
    quantity_after: item.quantity, reason, sale_id: saleId, actor_id: actor, created_at: nowIso(),
  });
}

function findItem(s: DemoState, u: DemoUser, id: string) {
  const item = s.items.find((i) => i.id === id && i.business_id === u.business_id);
  if (!item || !canAccessStore(s, u, item.store_id)) fail("ITEM_NOT_FOUND");
  return item!;
}

export function sellItem(
  s: DemoState, uid: string | null, itemId: string, qty: number, at?: string, payment: PaymentInput = { method: "cash" },
  proofPath: string | null = null,
): SellResult {
  const u = requireUser(s, uid);
  if (!Number.isInteger(qty) || qty <= 0 || qty > 10000) fail("INVALID_QUANTITY");
  const item = s.items.find((i) => i.id === itemId && i.business_id === u.business_id) ?? fail("ITEM_NOT_FOUND");
  if (!canAccessStore(s, u, item.store_id)) fail("NOT_STORE_MEMBER");
  if (item.archived) fail("ITEM_ARCHIVED");
  if (s.stores.find((x) => x.id === item.store_id)?.status === "closed") fail("STORE_CLOSED");
  if (item.quantity < qty) fail("OUT_OF_STOCK", `Requested ${qty}, only ${item.quantity} left`);
  const total = qty * item.price_cents;
  let cash = total, credit = 0, other = 0;
  const otherName = payment.other_name?.trim() || null;
  if (payment.method === "credit") { cash = 0; credit = total; }
  else if (payment.method === "other") {
    if (!otherName || otherName.length > 60) fail("INVALID_PAYMENT");
    cash = 0; other = total;
  }
  else if (payment.method === "split") {
    // Same rule as the database: both parts > 0 and they add up to the total.
    if (!payment.cash_cents || payment.cash_cents <= 0 || payment.cash_cents >= total) fail("INVALID_PAYMENT");
    cash = payment.cash_cents!; credit = total - cash;
  } else if (payment.method !== "cash") fail("INVALID_PAYMENT");
  const cardParts = payment.card_parts?.length ? payment.card_parts : null;
  if (cardParts && cardParts.reduce((a, b) => a + b, 0) !== credit) fail("INVALID_PAYMENT");
  const before = stockStatus(item.quantity, item.low_stock_threshold);
  const sale = {
    id: newId(), business_id: item.business_id, store_id: item.store_id, item_id: item.id, sold_by: u.id,
    item_name: item.name, size: item.size, color: item.color, quantity: qty, unit_price_cents: item.price_cents,
    total_cents: total, created_at: at ?? nowIso(), voided_at: null, voided_by: null,
    payment_method: payment.method, cash_cents: cash, credit_cents: credit, other_cents: other,
    payment_other: payment.method === "other" ? otherName : null, proof_path: proofPath,
    ...(cardParts ? { card_parts: cardParts } : {}),
  };
  s.sales.push(sale);
  moveStock(s, item, -qty, "sale", u.id, sale.id);
  return {
    sale_id: sale.id, item_id: item.id, item_name: item.name, size: item.size, color: item.color,
    quantity_sold: qty, total_cents: sale.total_cents, quantity_after: item.quantity,
    payment_method: payment.method, cash_cents: cash, credit_cents: credit, other_cents: other,
    payment_other: payment.method === "other" ? otherName : null,
    status_before: before, status_after: stockStatus(item.quantity, item.low_stock_threshold),
  };
}

/** Same rules as sell_cart: all lines or none; one payment spread over the lines. */
export function sellCart(
  s: DemoState, uid: string | null, lines: { itemId: string; quantity: number }[], payment: PaymentInput,
  proofPath: string | null = null,
): CartResult {
  requireUser(s, uid);
  const merged = new Map<string, number>();
  for (const l of lines) merged.set(l.itemId, (merged.get(l.itemId) ?? 0) + l.quantity);
  if (merged.size === 0 || merged.size > 50) fail("INVALID_QUANTITY");
  const ordered = [...merged.entries()].sort(([a], [b]) => a.localeCompare(b));
  const priceOf = (id: string) => (s.items.find((i) => i.id === id) ?? fail("ITEM_NOT_FOUND")).price_cents;
  const total = ordered.reduce((n, [id, q]) => n + q * priceOf(id), 0);
  if (payment.method === "split" && (!payment.cash_cents || payment.cash_cents <= 0 || payment.cash_cents >= total)) fail("INVALID_PAYMENT");
  let left = payment.method === "cash" ? total : payment.method === "split" ? payment.cash_cents! : 0;
  const cartId = newId();
  const results: SellResult[] = [];
  for (const [id, q] of ordered) {
    const lt = q * priceOf(id);
    let pay: PaymentInput = { method: payment.method, other_name: payment.other_name };
    if (payment.method === "split") {
      if (left >= lt) { pay = { method: "cash" }; left -= lt; }
      else if (left > 0) { pay = { method: "split", cash_cents: left }; left = 0; }
      else pay = { method: "credit" };
    }
    const r = sellItem(s, uid, id, q, undefined, pay, proofPath);
    const sale = s.sales.find((x) => x.id === r.sale_id);
    if (sale) (sale as typeof sale & { cart_id?: string }).cart_id = cartId;
    results.push(r);
  }
  if (payment.card_parts?.length) {
    const cash = payment.method === "split" ? payment.cash_cents! : 0;
    if (payment.card_parts.reduce((a, b) => a + b, 0) !== total - cash) fail("INVALID_PAYMENT");
    for (const x of s.sales) if ((x as typeof x & { cart_id?: string }).cart_id === cartId) Object.assign(x, { card_parts: payment.card_parts });
  }
  return { cart_id: cartId, total_cents: total, lines: results };
}

/** Same rules as set_sale_proof: anyone who can see the store; a checkout's lines share one proof. */
export function setSaleProof(s: DemoState, uid: string | null, saleId: string, proofPath: string | null) {
  const u = requireUser(s, uid);
  const sale = s.sales.find((x) => x.id === saleId && x.business_id === u.business_id) ?? fail("SALE_NOT_FOUND");
  if (!canAccessStore(s, u, sale.store_id)) fail("SALE_NOT_FOUND");
  const cart = (sale as typeof sale & { cart_id?: string | null }).cart_id;
  for (const x of s.sales) {
    if (x.id === saleId || (cart && (x as typeof x & { cart_id?: string | null }).cart_id === cart)) x.proof_path = proofPath;
  }
}

type ItemFields = {
  id?: string;
  image_path?: string | null;
  variant_image_path?: string | null;
  variation_image_path?: string | null;
  tags?: string[];
  location?: string | null;
  brand?: string | null;
  catalog_id?: string | null;
  alt_name?: string | null;
  alt_lang?: "en" | "he" | null;
  alt_source?: "manual" | "auto" | null;
  name: string; sku: string | null; category: string | null; size: string | null; color: string | null;
  price_cents: number; cost_cents: number; low_stock_threshold: number;
};

function checkVariant(s: DemoState, storeId: string, name: string, size: string | null, color: string | null, exceptId?: string) {
  const norm = normIdentity;
  if (s.items.some((i) => i.store_id === storeId && !i.archived && i.id !== exceptId && norm(i.name) === norm(name)
    && norm(i.size) === norm(size) && norm(i.color) === norm(color))) {
    throw Object.assign(new DemoError("VARIANT_EXISTS"), { code: "23505" });
  }
}

function checkSku(s: DemoState, storeId: string, sku: string | null, exceptId?: string) {
  if (sku && s.items.some((i) => i.store_id === storeId && !i.archived && i.id !== exceptId && i.sku?.toLowerCase() === sku.toLowerCase())) {
    throw Object.assign(new DemoError("DUPLICATE"), { code: "23505" });
  }
}

/** Same as the database: an in-store EAN-13 starting with 2. */
export function newItemCode() {
  const d = "2" + Array.from({ length: 11 }, () => Math.floor(Math.random() * 10)).join("");
  const sum = [...d].reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0);
  return d + ((10 - (sum % 10)) % 10);
}

export function createItem(s: DemoState, uid: string | null, input: ItemFields & { store_id: string; quantity: number }) {
  const u = requireUser(s, uid);
  if (!canAccessStore(s, u, input.store_id)) fail("NOT_STORE_MEMBER");
  // Client row id (F-14): a retry returns the row that already landed.
  if (input.id) {
    const existing = s.items.find((i) => i.id === input.id);
    if (existing) {
      if (existing.store_id !== input.store_id) fail("DUPLICATE");
      return existing;
    }
  }
  checkSku(s, input.store_id, input.sku);
  checkVariant(s, input.store_id, input.name, input.size, input.color);
  const store = s.stores.find((x) => x.id === input.store_id)!;
  const item: DemoItem = {
    ...input, alt_name: input.alt_name ?? null, alt_lang: input.alt_lang ?? null,
    alt_source: input.alt_source ?? null,
    image_path: input.image_path ?? null, variant_image_path: input.variant_image_path ?? null, variation_image_path: input.variation_image_path ?? null, id: input.id ?? newId(), business_id: store.business_id, store_id: store.id, archived: false,
    sku: input.sku?.trim() || newItemCode(),
    created_at: nowIso(), updated_at: nowIso(), created_by: u.id, updated_by: u.id,
  };
  s.items.push(item);
  s.movements.push({
    id: newId(), business_id: item.business_id, store_id: item.store_id, item_id: item.id, delta: item.quantity,
    quantity_after: item.quantity, reason: "initial", sale_id: null, actor_id: u.id, created_at: nowIso(),
  });
  return item;
}

/** Owner, or the store is still in setup mode. */
export function canEditDirectly(s: DemoState, u: DemoUser, storeId: string) {
  return isOwner(u) || s.stores.find((x) => x.id === storeId)?.inventory_locked_at === null;
}

export function editItem(s: DemoState, uid: string | null, itemId: string, changes: Partial<ItemFields> & { quantity_delta?: number; _rename_product?: boolean; _product_wide?: boolean }) {
  const u = requireUser(s, uid);
  const item = findItem(s, u, itemId);
  if (!canEditDirectly(s, u, item.store_id)) fail("EDIT_REQUIRES_APPROVAL");
  applyEdit(s, u, item, changes);
}

/** Shared product fields: they follow the catalog copies in other stores. */
export const SHARED_FIELDS = ["name", "category", "price_cents", "cost_cents", "brand", "tags", "image_path", "alt_name", "alt_lang", "alt_source"];

/** Catalog copies of a row (same catalog_id, other stores; archived included so shared fields stay current). */
export function catalogCopies(s: DemoState, rows: DemoItem[]) {
  const catalogIds = new Set(rows.map((r) => r.catalog_id).filter(Boolean));
  const own = new Set(rows.map((r) => r.id));
  return s.items.filter((i) => !own.has(i.id)
    && i.catalog_id && catalogIds.has(i.catalog_id));
}

/**
 * Rows a name change lands on: the item and its catalog copies, plus every
 * sibling variation (and their copies) when the whole product is renamed.
 */
export function nameRows(s: DemoState, item: DemoItem, wholeProduct: boolean) {
  const siblings = wholeProduct
    ? s.items.filter((i) => i.store_id === item.store_id
        && normIdentity(i.name) === normIdentity(item.name))
    : [item];
  const byId = new Map([...siblings, ...catalogCopies(s, siblings)].map((r) => [r.id, r]));
  return [...byId.values()];
}

/** Throws RENAME_CLASH (details = existing name) before anything changes. */
export function assertNoEditClash(s: DemoState, targets: EditTarget[]) {
  const clash = findEditClash(s.items, targets);
  if (clash) fail("RENAME_CLASH", clash.existingName);
  return clash;
}

function applyEdit(s: DemoState, u: DemoUser, item: DemoItem, changes: Partial<ItemFields> & { quantity_delta?: number; _rename_product?: boolean; _product_wide?: boolean }) {
  const { quantity_delta, _rename_product, _product_wide, ...fields } = changes;
  // Rename clears the other-language name unless confirmed in this save.
  if (fields.name !== undefined && normIdentity(fields.name) !== normIdentity(item.name)
    && !("alt_name" in fields)) {
    fields.alt_name = null; fields.alt_lang = null; fields.alt_source = null;
  }
  if (fields.sku !== undefined) checkSku(s, item.store_id, fields.sku, item.id);
  const wholeProduct = !!(_rename_product || _product_wide);
  const renamed = fields.name !== undefined ? nameRows(s, item, wholeProduct) : [];
  // Pre-flight across every affected store: a clash changes nothing.
  if (fields.name !== undefined || fields.size !== undefined || fields.color !== undefined) {
    const newName = fields.name ?? item.name;
    const rows = (renamed.length ? renamed : [item]).filter((r) => !r.archived);
    assertNoEditClash(s, rows.map((r) => r.id === item.id
      ? {
          id: r.id, store_id: r.store_id, currentName: r.name, name: newName,
          size: fields.size !== undefined ? fields.size : r.size,
          color: fields.color !== undefined ? fields.color : r.color,
          changed: normIdentity(newName) !== normIdentity(r.name)
            || (fields.size !== undefined && normIdentity(fields.size) !== normIdentity(r.size))
            || (fields.color !== undefined && normIdentity(fields.color) !== normIdentity(r.color)),
        }
      : {
          id: r.id, store_id: r.store_id, currentName: r.name, name: newName,
          size: r.size, color: r.color,
          changed: normIdentity(newName) !== normIdentity(r.name),
        }));
  }
  if (quantity_delta && item.quantity + quantity_delta < 0) {
    fail("OUT_OF_STOCK", `Cannot remove ${-quantity_delta}, only ${item.quantity} left`);
  }
  Object.assign(item, fields, { updated_at: nowIso(), updated_by: u.id });
  if (quantity_delta) moveStock(s, item, quantity_delta, quantity_delta > 0 ? "restock" : "edit", u.id);
  // Shared fields propagate to catalog copies; a product-wide edit (or a
  // whole-product rename, for the name) also lands on sibling variations.
  const shared = Object.fromEntries(Object.entries(fields)
    .filter(([k]) => SHARED_FIELDS.includes(k)));
  if (Object.keys(shared).length) {
    const altOnly = Object.fromEntries(Object.entries(shared)
      .filter(([k]) => ["alt_name", "alt_lang", "alt_source"].includes(k)));
    const productWide = _product_wide
      ? Object.fromEntries(Object.entries(shared).filter(([k]) => k !== "image_path"))
      : { ...("name" in shared ? { name: shared.name } : {}), ...altOnly };
    const siblings = wholeProduct || Object.keys(altOnly).length
      ? nameRows(s, item, true).filter((r) => r.store_id === item.store_id)
      : [];
    for (const sib of siblings) {
      if (sib.id !== item.id && Object.keys(productWide).length) {
        Object.assign(sib, productWide, { updated_at: nowIso(), updated_by: u.id });
      }
    }
    for (const copy of catalogCopies(s, [item])) {
      if (siblings.some((x) => x.id === copy.id)) continue;
      Object.assign(copy, shared, { updated_at: nowIso(), updated_by: u.id });
    }
    if (Object.keys(productWide).length) {
      for (const copy of catalogCopies(s, siblings)) {
        if (copy.id === item.id || siblings.some((x) => x.id === copy.id)) continue;
        Object.assign(copy, productWide, { updated_at: nowIso(), updated_by: u.id });
      }
    }
  }
}

/** Photos and rack location never need approval; the product photo is shared. */
export function setItemImage(
  s: DemoState, uid: string | null, itemId: string,
  photo: { image_path?: string | null; variant_image_path?: string | null; variation_image_path?: string | null; location?: string | null },
) {
  const u = requireUser(s, uid);
  const item = findItem(s, u, itemId);
  Object.assign(item, photo);
  item.updated_at = nowIso();
  if ("image_path" in photo) {
    for (const copy of catalogCopies(s, [item])) {
      copy.image_path = photo.image_path ?? null;
      copy.updated_at = nowIso();
    }
  }
}

export function addStock(s: DemoState, uid: string | null, itemId: string, qty: number) {
  const u = requireUser(s, uid);
  const item = findItem(s, u, itemId);
  if (item.archived) fail("ITEM_NOT_FOUND");
  moveStock(s, item, qty, "restock", u.id);
  return item.quantity;
}

export function removeStock(s: DemoState, uid: string | null, itemId: string, qty: number) {
  const u = requireUser(s, uid);
  const item = findItem(s, u, itemId);
  if (!canEditDirectly(s, u, item.store_id)) fail("STOCK_REMOVAL_REQUIRES_APPROVAL");
  if (item.quantity < qty) fail("OUT_OF_STOCK");
  moveStock(s, item, -qty, "edit", u.id);
}

export function setArchived(
  s: DemoState, uid: string | null, itemId: string, archived: boolean,
  opts?: { quantity?: number; newCode?: boolean },
) {
  const u = requireUser(s, uid);
  if (!isOwner(u)) fail("ARCHIVE_REQUIRES_APPROVAL");
  const item = findItem(s, u, itemId);
  if (item.archived === archived) fail("UPDATE_NO_ROW");
  if (!archived) {
    // Sync shared fields from the current live catalog copy first.
    const liveCopy = catalogCopies(s, [item]).find((c) => !c.archived);
    if (liveCopy) {
      for (const k of SHARED_FIELDS) {
        (item as Record<string, unknown>)[k] = (liveCopy as Record<string, unknown>)[k];
      }
    }
    // Restoring onto a variation recreated meanwhile would clash.
    assertNoEditClash(s, [{
      id: item.id, store_id: item.store_id, currentName: item.name, name: item.name,
      size: item.size, color: item.color, changed: true,
    }]);
    if (item.sku && s.items.some((i) => i.store_id === item.store_id && !i.archived
      && i.id !== item.id && i.sku?.toLowerCase() === item.sku!.toLowerCase())) {
      if (!opts?.newCode) fail("BARCODE_CLASH");
      let code = newItemCode();
      while (s.items.some((i) => i.store_id === item.store_id && !i.archived
        && i.sku?.toLowerCase() === code.toLowerCase())) code = newItemCode();
      item.sku = code;
    }
    if (opts?.quantity !== undefined) item.quantity = Math.max(0, Math.floor(opts.quantity));
  }
  item.archived = archived;
  item.updated_at = nowIso();
  return item;
}

/** Exact live rows a removal scope covers (REQ-3). */
export function removeScopeRows(s: DemoState, item: DemoItem, scope: RemoveScope): DemoItem[] {
  let targets = [item];
  if (scope === "product-store" || scope === "product-everywhere") {
    targets = s.items.filter((i) => !i.archived && i.store_id === item.store_id
      && normIdentity(i.name) === normIdentity(item.name));
    if (!targets.some((r) => r.id === item.id)) targets.push(item);
  }
  if (scope === "variation-everywhere" || scope === "product-everywhere") {
    const copies = catalogCopies(s, targets).filter((c) => !c.archived);
    targets = [...new Map([...targets, ...copies].map((r) => [r.id, r])).values()];
    if (!targets.some((r) => r.catalog_id)) {
      const extra = s.items.filter((i) => !i.archived && i.business_id === item.business_id
        && normIdentity(i.name) === normIdentity(item.name)
        && (scope === "product-everywhere"
          || (normIdentity(i.size) === normIdentity(item.size)
            && normIdentity(i.color) === normIdentity(item.color))));
      targets = [...new Map([...targets, ...extra].map((r) => [r.id, r])).values()];
    }
  }
  return targets;
}

export function removeWithScope(
  s: DemoState, uid: string | null, itemId: string, scope: RemoveScope,
): string[] {
  const u = requireOwner(s, uid);
  const item = findItem(s, u, itemId);
  if (item.archived) fail("UPDATE_NO_ROW");
  const rows = removeScopeRows(s, item, scope);
  for (const r of rows) { r.archived = true; r.updated_at = nowIso(); }
  return rows.map((r) => r.id);
}

// -------------------------------------------------------------- approvals ---

const EDITABLE = ["name", "sku", "category", "size", "color", "price_cents", "cost_cents", "low_stock_threshold", "quantity_delta", "brand", "tags", "alt_name", "alt_lang", "alt_source", "_rename_product", "_product_wide"];

export function requestApproval(
  s: DemoState, uid: string | null, kind: DemoApproval["kind"], targetId: string, reason?: string | null,
  changes?: Record<string, unknown> | null,
) {
  const u = requireUser(s, uid);
  let storeId: string | undefined;
  if (kind === "void_sale") {
    const sale = s.sales.find((x) => x.id === targetId && x.business_id === u.business_id);
    if (sale?.voided_at) fail("SALE_ALREADY_VOIDED");
    storeId = sale?.store_id;
  } else {
    storeId = s.items.find((x) => x.id === targetId && x.business_id === u.business_id)?.store_id;
  }
  if (!storeId || !canAccessStore(s, u, storeId)) fail("NOT_FOUND");
  if (kind === "edit_item") {
    if (!changes || Object.keys(changes).length === 0) fail("NO_CHANGES");
    for (const k of Object.keys(changes!)) if (!EDITABLE.includes(k)) fail("INVALID_CHANGE_FIELD", k);
  }
  const dupe = s.approvals.some((r) => r.status === "pending" && r.kind === kind &&
    (kind === "void_sale" ? r.sale_id === targetId : r.item_id === targetId));
  if (dupe) fail("REQUEST_ALREADY_PENDING");
  const req: DemoApproval = {
    id: newId(), business_id: u.business_id, store_id: storeId!, kind,
    item_id: kind === "void_sale" ? null : targetId, sale_id: kind === "void_sale" ? targetId : null,
    changes: kind === "void_sale" ? null : (changes ?? null), reason: reason?.trim() || null, status: "pending",
    requested_by: u.id, requested_at: nowIso(), decided_by: null, decided_at: null, decision_note: null,
  };
  s.approvals.push(req);
  return req.id;
}

export function voidSale(s: DemoState, uid: string | null, saleId: string) {
  const u = requireOwner(s, uid);
  const sale = s.sales.find((x) => x.id === saleId && x.business_id === u.business_id) ?? fail("SALE_NOT_FOUND");
  if (sale.voided_at) fail("SALE_ALREADY_VOIDED");
  sale.voided_at = nowIso();
  sale.voided_by = u.id;
  const item = s.items.find((i) => i.id === sale.item_id);
  if (item) moveStock(s, item, sale.quantity, "void", u.id, sale.id);
}

export function decideApproval(s: DemoState, uid: string | null, requestId: string, approve: boolean, note?: string) {
  const u = requireOwner(s, uid);
  const req = s.approvals.find((r) => r.id === requestId && r.business_id === u.business_id) ?? fail("NOT_FOUND");
  if (req.status !== "pending") fail("ALREADY_DECIDED");
  if (approve) {
    if (req.kind === "void_sale") voidSale(s, uid, req.sale_id!);
    else if (req.kind === "archive_item") {
      const scope = (req.changes?.scope as RemoveScope | undefined) ?? "variation-store";
      removeWithScope(s, uid, req.item_id!, scope);
    }
    else applyEdit(s, u, findItem(s, u, req.item_id!), req.changes as Partial<ItemFields> & { quantity_delta?: number; _rename_product?: boolean; _product_wide?: boolean });
  }
  Object.assign(req, {
    status: approve ? "approved" : "rejected", decided_by: u.id, decided_at: nowIso(), decision_note: note?.trim() || null,
  });
}

// ----------------------------------------------------------------- stores ---

// ------------------------------------------------------------------ plans ---
// Same rules as migration 17: open stores and active employees count.
export const openStores = (s: DemoState, businessId: string) =>
  s.stores.filter((x) => x.business_id === businessId && x.status !== "closed").length;
export const activeEmployees = (s: DemoState, businessId: string) =>
  s.users.filter((x) => x.business_id === businessId && x.role === "employee" && x.active).length;
/** Older demo businesses have no plan saved: use the smallest one that fits them. */
export function demoPlan(s: DemoState, businessId: string) {
  const b = s.businesses.find((x) => x.id === businessId);
  if (b?.plan) return planStatus(b.plan, b.plan_ends_at).plan ?? planThatFits(openStores(s, businessId), activeEmployees(s, businessId));
  return planThatFits(openStores(s, businessId), activeEmployees(s, businessId));
}
function checkStoreLimit(s: DemoState, businessId: string) {
  const max = demoPlan(s, businessId).stores;
  if (max !== null && openStores(s, businessId) >= max) fail("PLAN_LIMIT_STORES");
}
function checkEmployeeLimit(s: DemoState, businessId: string) {
  const max = demoPlan(s, businessId).employees;
  if (max !== null && activeEmployees(s, businessId) >= max) fail("PLAN_LIMIT_EMPLOYEES");
}

export function saveStore(s: DemoState, uid: string | null, row: Pick<DemoStore, "name" | "type" | "address" | "starts_at" | "ends_at" | "status">, id?: string) {
  const u = requireOwner(s, uid);
  if (id) {
    const store = s.stores.find((x) => x.id === id && x.business_id === u.business_id) ?? fail("NOT_FOUND");
    if (store.status === "closed" && row.status !== "closed") checkStoreLimit(s, u.business_id);
    Object.assign(store, row);
    return store.id;
  }
  if (row.status !== "closed") checkStoreLimit(s, u.business_id);
  const store: DemoStore = {
    id: newId(), business_id: u.business_id, ...row, inventory_locked_at: null, inventory_locked_by: null, created_at: nowIso(),
    // New stores are the same kind as the business's first store.
    store_type: s.stores.filter((x) => x.business_id === u.business_id).sort((a, b) => a.created_at.localeCompare(b.created_at))[0]?.store_type
      ?? s.businesses.find((b) => b.id === u.business_id)?.store_type ?? "catalog",
  };
  s.stores.push(store);
  return store.id;
}

export function setSetupLocked(s: DemoState, uid: string | null, storeId: string, locked: boolean) {
  const u = requireUser(s, uid);
  if (!canAccessStore(s, u, storeId)) fail("NOT_FOUND");
  if (!locked && !isOwner(u)) fail("OWNER_ONLY");
  const store = s.stores.find((x) => x.id === storeId)!;
  if (locked && store.inventory_locked_at) return;
  store.inventory_locked_at = locked ? nowIso() : null;
  store.inventory_locked_by = locked ? u.id : null;
}

export function setStoreMembers(s: DemoState, uid: string | null, storeId: string, profileIds: string[]) {
  const u = requireOwner(s, uid);
  if (!canAccessStore(s, u, storeId)) fail("NOT_FOUND");
  const valid = profileIds.filter((id) => s.users.some((p) => p.id === id && p.business_id === u.business_id));
  s.members = s.members.filter((m) => m.store_id !== storeId)
    .concat(valid.map((profile_id) => ({ store_id: storeId, profile_id, business_id: u.business_id })));
}

// -------------------------------------------------------------- employees ---

export function createEmployee(
  s: DemoState, uid: string | null,
  v: { full_name: string; email: string; password_hash: string; hourly_rate_cents: number; store_ids: string[] },
) {
  const u = requireOwner(s, uid);
  if (s.users.some((p) => p.email.toLowerCase() === v.email.toLowerCase())) fail("EMAIL_TAKEN");
  checkEmployeeLimit(s, u.business_id);
  const id = newId();
  s.users.push({
    id, business_id: u.business_id, full_name: v.full_name, email: v.email.toLowerCase(), role: "employee",
    active: true, password_hash: v.password_hash, created_at: nowIso(),
  });
  s.pay.push({ profile_id: id, business_id: u.business_id, hourly_rate_cents: v.hourly_rate_cents, updated_at: nowIso() });
  for (const store_id of v.store_ids) {
    if (canAccessStore(s, u, store_id)) s.members.push({ store_id, profile_id: id, business_id: u.business_id });
  }
  return id;
}

export function updateEmployee(
  s: DemoState, uid: string | null, v: { profile_id: string; full_name: string; hourly_rate_cents: number; store_ids: string[] },
) {
  const u = requireOwner(s, uid);
  const p = s.users.find((x) => x.id === v.profile_id && x.business_id === u.business_id) ?? fail("NOT_FOUND");
  p.full_name = v.full_name;
  const pay = s.pay.find((x) => x.profile_id === p.id);
  if (pay) Object.assign(pay, { hourly_rate_cents: v.hourly_rate_cents, updated_at: nowIso() });
  else s.pay.push({ profile_id: p.id, business_id: u.business_id, hourly_rate_cents: v.hourly_rate_cents, updated_at: nowIso() });
  s.members = s.members.filter((m) => m.profile_id !== p.id)
    .concat(v.store_ids.filter((id) => canAccessStore(s, u, id)).map((store_id) => ({ store_id, profile_id: p.id, business_id: u.business_id })));
}

export function updateMySettings(
  s: DemoState, uid: string | null, v: { full_name: string; default_store_id: string | null; business_name?: string },
) {
  const u = requireUser(s, uid);
  if (v.default_store_id && !canAccessStore(s, u, v.default_store_id)) fail("STORE_NOT_ACCESSIBLE");
  u.full_name = v.full_name;
  u.default_store_id = v.default_store_id;
  if (u.role === "owner" && v.business_name) {
    const b = s.businesses.find((x) => x.id === u.business_id);
    if (b) b.name = v.business_name;
  }
}

export function setEmployeeActive(s: DemoState, uid: string | null, profileId: string, active: boolean) {
  const u = requireOwner(s, uid);
  const p = s.users.find((x) => x.id === profileId && x.business_id === u.business_id && x.role === "employee") ?? fail("NOT_FOUND");
  if (active && !p.active) checkEmployeeLimit(s, u.business_id);
  p.active = active;
}

// ------------------------------------------------------------------- time ---

export function clockIn(s: DemoState, uid: string | null, storeId: string) {
  const u = requireUser(s, uid);
  if (!canAccessStore(s, u, storeId)) fail("NOT_STORE_MEMBER");
  if (s.stores.find((x) => x.id === storeId)?.status === "closed") fail("STORE_CLOSED");
  if (s.shifts.some((t) => t.profile_id === u.id && t.clock_out === null)) fail("ALREADY_CLOCKED_IN");
  s.shifts.push({
    id: newId(), business_id: u.business_id, store_id: storeId, profile_id: u.id, clock_in: nowIso(), clock_out: null,
    hourly_rate_cents_snapshot: s.pay.find((p) => p.profile_id === u.id)?.hourly_rate_cents ?? 0, note: null, edited_by: null,
    opening_float_cents: null,
  });
}

export function setOpeningFloat(s: DemoState, uid: string | null, cents: number) {
  const u = requireUser(s, uid);
  if (!Number.isInteger(cents) || cents < 0) fail("INVALID_AMOUNT");
  const open = s.shifts.find((t) => t.profile_id === u.id && t.clock_out === null) ?? fail("NOT_CLOCKED_IN");
  open.opening_float_cents = cents;
}

export function clockOut(s: DemoState, uid: string | null) {
  const u = requireUser(s, uid);
  const open = s.shifts.find((t) => t.profile_id === u.id && t.clock_out === null) ?? fail("NOT_CLOCKED_IN");
  open.clock_out = nowIso();
}

export function saveShift(
  s: DemoState, uid: string | null,
  v: { id?: string; profile_id: string; store_id: string; clock_in: string; clock_out: string | null; hourly_rate_cents_snapshot: number; note: string | null },
) {
  const u = requireOwner(s, uid);
  if (!s.users.some((p) => p.id === v.profile_id && p.business_id === u.business_id) || !canAccessStore(s, u, v.store_id)) fail("NOT_FOUND");
  if (!v.clock_out && s.shifts.some((t) => t.profile_id === v.profile_id && t.clock_out === null && t.id !== v.id)) {
    throw Object.assign(new DemoError("OPEN_SHIFT_EXISTS"), { code: "23505" });
  }
  if (v.id) {
    const t = s.shifts.find((x) => x.id === v.id && x.business_id === u.business_id) ?? fail("NOT_FOUND");
    Object.assign(t, v, { edited_by: u.id });
  } else {
    s.shifts.push({ ...v, id: newId(), business_id: u.business_id, edited_by: u.id });
  }
}

export function deleteShift(s: DemoState, uid: string | null, id: string) {
  const u = requireOwner(s, uid);
  s.shifts = s.shifts.filter((t) => !(t.id === id && t.business_id === u.business_id));
}
