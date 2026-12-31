"use client";

import { z } from "zod";
import { friendlyError } from "@/lib/errors";
import { safeActions } from "@/lib/safe-call";
import { variantLabel } from "@/lib/format";
import { clientLang, tClient as tr } from "@/i18n/client";
import { pieceWord, STORE_TYPES, storedCategory } from "@/lib/tags";
import { newRackPhotoSchema, rackSpotsSchema } from "@/lib/rack-photos";
import type { AppActions } from "@/lib/actions-context";
import type { ActionResult } from "@/lib/types";
import {
  cartSchema, proofPath, settingsSchema, createEmployeeSchema, itemFields, newItemSchema, newItemsSchema, newPieceSchema, paymentSchema, qty, storeSchema, storeToRow, timeEntrySchema, updateEmployeeSchema, uuid,
} from "@/lib/validation";
import * as L from "./logic";
import { clashMessage, findEditClash, normIdentity, renameTargets } from "@/lib/rename-clash";
import { dedupeCreateRows } from "@/lib/catalog";
import type { CreateCardResult } from "@/lib/types";
import { commit, getState, getUserId, hashPassword } from "./store";

function run<T>(fn: () => T, message?: string): ActionResult<T> {
  try {
    const data = fn();
    return { ok: true, data, message };
  } catch (e) {
    if (e instanceof L.DemoError) {
      const err = e as L.DemoError & { code?: string };
      return { ok: false, error: friendlyError({ message: e.message, details: e.details ?? null, code: err.code }, tr) };
    }
    console.error(e);
    return { ok: false, error: tr("errors.generic") };
  }
}
const invalid = (e: z.ZodError) => ({ ok: false as const, error: tr(e.issues[0]?.message ?? "errors.invalidInput") });
const me = () => L.currentUser(getState(), getUserId());

/** Plain-language clash rejection naming the existing product (BIN-01). */
function clashError(targets: Parameters<typeof findEditClash>[1]) {
  const st = getState();
  const clash = findEditClash(st.items, targets);
  if (!clash) return null;
  const store = st.stores.find((x) => x.id === clash.storeId)?.name ?? null;
  return { ok: false as const, error: clashMessage(tr, clash, store, clientLang()) };
}



/**
 * Demo twin of the server createItems core: within-batch dedupe (BIN-06),
 * skip existing variations, shared catalog_id, inserted rows returned
 * for state merge (BIN-04). One commit: all-or-nothing per card.
 */
function createItemsDemo(input: unknown): CreateCardResult {
  const p = newItemsSchema.safeParse(input);
  if (!p.success) return { ok: false, error: tr(p.error.issues[0]?.message ?? "errors.invalidInput") };
  const deduped = dedupeCreateRows(p.data);
  if (deduped.skuClash) return { ok: false, error: tr("scan.duplicateInStore", { code: deduped.skuClash }) };
  const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
  const keyOf = (r: { store_id: string; name: string; size?: string | null; color?: string | null }) =>
    [r.store_id, norm(r.name), norm(r.size), norm(r.color)].join("|");
  const taken = new Set(getState().items.filter((i) => !i.archived).map(keyOf));
  const fresh = deduped.rows.filter((r) => !taken.has(keyOf(r)));
  const skipped = deduped.rows.filter((r) => taken.has(keyOf(r)))
    .map((r) => variantLabel(r.size, r.color) || r.name);
  if (!fresh.length) return { ok: false, error: tr("errors.allVariantsExist", { list: skipped.join(", ") }) };
  const catalogByKey = new Map<string, string>();
  for (const i of getState().items) {
    if (!i.archived && i.catalog_id) catalogByKey.set([norm(i.name), norm(i.size), norm(i.color)].join("|"), i.catalog_id);
  }
  const linked = fresh.map((row) => {
    const k = [norm(row.name), norm(row.size), norm(row.color)].join("|");
    if (!catalogByKey.has(k)) catalogByKey.set(k, crypto.randomUUID());
    return { ...row, catalog_id: row.catalog_id ?? catalogByKey.get(k) };
  });
  const r = run(() => commit((st) =>
    linked.map((row) => L.withStatus(L.createItem(st, getUserId(), row)))));
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, added: linked.length, skipped, items: r.data ?? [] };
}

/** Same signatures as the server actions; runs the browser rules against localStorage. */
const rawDemoActions: AppActions = {
  async sellItem(input) {
    const p = z.object({ itemId: uuid, quantity: qty, payment: paymentSchema.optional(), proofPath }).safeParse(input);
    if (!p.success) return invalid(p.error);
    return run(() => commit((s) => L.sellItem(s, getUserId(), p.data.itemId, p.data.quantity, undefined, p.data.payment, p.data.proofPath ?? null)));
  },
  async sellCart(input) {
    const p = cartSchema.safeParse(input);
    if (!p.success) return invalid(p.error);
    return run(() => commit((s) => L.sellCart(s, getUserId(), p.data.lines, p.data.payment, p.data.proofPath ?? null)));
  },
  async createItem(input) {
    const p = newItemSchema.safeParse(input);
    if (!p.success) return invalid(p.error);
    const r = run(() => commit((s) => { L.createItem(s, getUserId(), p.data); }), tr("toasts.itemAdded"));
    return r.ok ? { ok: true, message: r.message } : r;
  },
  async createItems(input) {
    const result = createItemsDemo(input);
    if (!result.ok) return result;
    return {
      ok: true as const,
      data: { added: result.added, skipped: result.skipped, items: result.items },
      message: result.skipped.length
        ? tr("toasts.addedSomeSkipped", { count: result.added, list: result.skipped.join(", ") })
        : tr("toasts.itemsAdded", { count: result.added }),
    };
  },
  async createItemsBatch(cards) {
    if (!Array.isArray(cards) || !cards.length || cards.length > 50) {
      return { ok: false as const, error: tr("errors.invalidInput") };
    }
    // Sequential, like the server: later cards see earlier cards' rows.
    return { ok: true as const, data: { cards: cards.map((card) => createItemsDemo(card)) } };
  },
  async saveItemEdit({ itemId, changes, reason, renameProduct }) {
    const p = itemFields.partial().safeParse(changes);
    if (!p.success) return invalid(p.error);
    const { image_path, variant_image_path, variation_image_path, location, ...rest } = p.data;
    // Brand and tags are shared product fields: like name/price they need
    // approval in a locked store. Only photos and rack location are direct.
    const approvalDiff = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) as Record<string, string | number | string[] | null>;
    const raw = changes as object;
    const directDiff: { image_path?: string | null; variant_image_path?: string | null; variation_image_path?: string | null; location?: string | null } = {};
    if ("image_path" in raw) directDiff.image_path = image_path ?? null;
    if ("variant_image_path" in raw) directDiff.variant_image_path = variant_image_path ?? null;
    if ("variation_image_path" in raw) directDiff.variation_image_path = variation_image_path ?? null;
    if (location !== undefined) directDiff.location = location;
    if (!Object.keys(approvalDiff).length && !Object.keys(directDiff).length) {
      return { ok: false, error: tr("errors.NO_CHANGES") };
    }
    const u = me();
    const item = getState().items.find((i) => i.id === itemId);
    if (!u || !item) return { ok: false, error: tr("errors.ITEM_NOT_FOUND") };
    // Pre-flight the rename/size/color across every affected store, so a
    // clash is rejected with nothing changed (also before filing approval).
    if ("name" in approvalDiff || "size" in approvalDiff || "color" in approvalDiff) {
      const st = getState();
      const rows = "name" in approvalDiff
        ? L.nameRows(st, item, !!renameProduct)
        : [item];
      const newName = typeof approvalDiff.name === "string" ? approvalDiff.name : item.name;
      const err = clashError(rows.map((r) => r.id === item.id
        ? {
            id: r.id, store_id: r.store_id, currentName: r.name, name: newName,
            size: "size" in approvalDiff ? approvalDiff.size as string | null : r.size,
            color: "color" in approvalDiff ? approvalDiff.color as string | null : r.color,
            changed: normIdentity(newName) !== normIdentity(r.name)
              || ("size" in approvalDiff && normIdentity(approvalDiff.size as string | null) !== normIdentity(r.size))
              || ("color" in approvalDiff && normIdentity(approvalDiff.color as string | null) !== normIdentity(r.color)),
          }
        : {
            id: r.id, store_id: r.store_id, currentName: r.name, name: newName,
            size: r.size, color: r.color,
            changed: normIdentity(newName) !== normIdentity(r.name),
          }));
      if (err) return err;
    }
    const appliedMessage = () => {
      const keys = [...Object.keys(approvalDiff), ...Object.keys(directDiff)];
      if (keys.length === 1 && keys[0] === "tags") return tr("tags.saved");
      if (keys.length === 1 && keys[0] === "location") return tr("pieces.locationSaved");
      const photoKeys = ["image_path", "variant_image_path", "variation_image_path"].filter((k) => k in directDiff);
      if (photoKeys.length && keys.length === photoKeys.length) {
        return photoKeys.some((k) => directDiff[k as keyof typeof directDiff]) ? tr("toasts.photoUpdated") : tr("toasts.photoRemoved");
      }
      return tr("toasts.itemUpdated");
    };
    if (Object.keys(approvalDiff).length && !L.canEditDirectly(getState(), u, item.store_id)) {
      // One commit: request filed and photo applied together, or neither.
      const r = run(() => commit((st) => {
        L.requestApproval(st, u.id, "edit_item", itemId, reason, {
          ...approvalDiff,
          ...(renameProduct && "name" in approvalDiff ? { _rename_product: true } : {}),
        });
        if (Object.keys(directDiff).length) L.setItemImage(st, u.id, itemId, directDiff);
      }), tr("toasts.editRequested"));
      return r.ok ? { ok: true, data: "requested" as const, message: r.message } : r;
    }
    // One commit: edit + catalog propagation land together or not at all.
    const r = run(() => commit((st) => {
      if (Object.keys(approvalDiff).length) {
        L.editItem(st, u.id, itemId, {
          ...approvalDiff,
          ...(renameProduct && "name" in approvalDiff ? { _rename_product: true } : {}),
        } as Parameters<typeof L.editItem>[3]);
      }
      if (Object.keys(directDiff).length) L.setItemImage(st, u.id, itemId, directDiff);
    }), appliedMessage());
    return r.ok ? { ok: true, data: "applied" as const, message: r.message } : r;
  },
  async saveProductEdit({ storeId, name, itemIds, changes, reason, photoScope, photoItemId }) {
    const st = getState();
    const allItems = st.items.filter((i) => !i.archived);
    const origin = itemIds?.length
      ? allItems.filter((i) => itemIds.includes(i.id) && i.store_id === storeId)
      : allItems.filter((i) => i.store_id === storeId && normIdentity(i.name) === normIdentity(name));
    if (!origin.length || (itemIds?.length && origin.length !== itemIds.length)) {
      return { ok: false, error: tr("errors.productNotFound") };
    }
    const targets = [...origin, ...L.catalogCopies(st, origin)];
    const parsed = itemFields.partial().safeParse(changes ?? {});
    if (!parsed.success) return invalid(parsed.error);
    const PRODUCT_FIELDS = ["name", "category", "image_path", "price_cents", "cost_cents", "low_stock_threshold", "brand", "tags"];
    const all = Object.fromEntries(Object.entries(parsed.data)
      .filter(([k, v]) => PRODUCT_FIELDS.includes(k) && v !== undefined)) as Record<string, string | number | string[] | null>;
    if (!Object.keys(all).length) return { ok: false, error: tr("errors.NO_CHANGES") };
    // Pre-flight the rename across every affected store (BIN-01/08).
    if (typeof all.name === "string") {
      const err = clashError(renameTargets(targets, all.name));
      if (err) return err;
    }
    const u = me();
    if (!u) return { ok: false, error: tr("errors.NOT_AUTHENTICATED") };
    const photoItem = photoScope === "product" && photoItemId
      ? targets.find((r) => r.id === photoItemId) : undefined;
    const photoRows = !("image_path" in all) ? []
      : photoItem
        ? targets.filter((r) => r.id === photoItem.id
            || (!!photoItem.catalog_id && r.catalog_id === photoItem.catalog_id))
        : targets;
    const { image_path: _img, ...uniform } = all;
    void _img;
    const applyPhoto = (draft: typeof st) => {
      for (const row of photoRows) {
        const target = draft.items.find((i) => i.id === row.id)!;
        target.image_path = all.image_path as string | null;
        target.updated_at = new Date().toISOString();
      }
    };
    if (!L.canEditDirectly(st, u, storeId) && Object.keys(uniform).length) {
      // A pending request on any variation blocks the whole save up front.
      const targetIds = new Set(targets.map((r) => r.id));
      if (st.approvals.some((r) => r.status === "pending" && r.kind === "edit_item"
        && r.item_id && targetIds.has(r.item_id))) {
        return { ok: false, error: tr("errors.REQUEST_ALREADY_PENDING") };
      }
      const r = run(() => commit((draft) => {
        for (const row of targets) {
          L.requestApproval(draft, u.id, "edit_item", row.id, reason,
            { ...uniform, _product_wide: true });
        }
        applyPhoto(draft);
      }), tr("toasts.changesRequested"));
      return r.ok ? { ok: true, message: r.message } : r;
    }
    // One commit for the whole product: all variations, all stores, or none.
    const r = run(() => commit((draft) => {
      for (const row of Object.keys(uniform).length ? origin : []) {
        L.editItem(draft, u.id, row.id, {
          ...uniform, _product_wide: true,
        } as Parameters<typeof L.editItem>[3]);
      }
      // Alert level is per store: copies get it only where editing is direct.
      if (uniform.low_stock_threshold !== undefined) {
        for (const copy of L.catalogCopies(draft, origin)) {
          if (L.canEditDirectly(draft, u, copy.store_id)) {
            copy.low_stock_threshold = uniform.low_stock_threshold as number;
          }
        }
      }
      applyPhoto(draft);
    }), tr("toasts.productUpdated"));
    return r.ok ? { ok: true, message: r.message } : r;
  },
  async addStock(input) {
    const p = z.object({ itemId: uuid, quantity: qty }).safeParse(input);
    if (!p.success) return invalid(p.error);
    return run(() => commit((s) => L.addStock(s, getUserId(), p.data.itemId, p.data.quantity)), tr("toasts.stockAdded", { count: p.data.quantity }));
  },
  async removeStock(input) {
    const p = z.object({ itemId: uuid, quantity: qty, reason: z.string().max(500).optional() }).safeParse(input);
    if (!p.success) return invalid(p.error);
    const u = me();
    const item = getState().items.find((i) => i.id === p.data.itemId);
    if (!u || !item) return { ok: false, error: tr("errors.ITEM_NOT_FOUND") };
    if (p.data.quantity > item.quantity) return { ok: false, error: tr("errors.removeTooMany", { count: item.quantity }) };
    const r = L.canEditDirectly(getState(), u, item.store_id)
      ? run(() => commit((s) => L.removeStock(s, u.id, p.data.itemId, p.data.quantity)), tr("toasts.stockRemoved", { count: p.data.quantity }))
      : run(() => commit((s) => { L.requestApproval(s, u.id, "edit_item", p.data.itemId, p.data.reason, { quantity_delta: -p.data.quantity }); }),
        tr("toasts.removalRequested"));
    return r.ok ? { ok: true, message: r.message } : r;
  },
  async removeItem({ itemId, reason }) {
    const u = me();
    const r = L.isOwner(u)
      ? run(() => commit((s) => L.setArchived(s, getUserId(), itemId, true)), tr("toasts.itemRemoved"))
      : run(() => commit((s) => { L.requestApproval(s, getUserId(), "archive_item", itemId, reason); }), tr("toasts.archiveRequested"));
    return r.ok ? { ok: true, message: r.message } : r;
  },
  async restoreItem(itemId) {
    const r = run(() => commit((s) => L.setArchived(s, getUserId(), itemId, false)), tr("toasts.itemRestored"));
    return r.ok ? { ok: true, message: r.message } : r;
  },

  async createStore(input) {
    const p = storeSchema.safeParse(input);
    if (!p.success) return invalid(p.error);
    return run(() => commit((s) => L.saveStore(s, getUserId(), storeToRow(p.data))), tr("toasts.storeCreated"));
  },
  async updateStore(storeId, input) {
    const p = storeSchema.safeParse(input);
    if (!p.success) return invalid(p.error);
    const r = run(() => commit((s) => L.saveStore(s, getUserId(), storeToRow(p.data), storeId)), tr("toasts.storeUpdated"));
    return r.ok ? { ok: true, message: r.message } : r;
  },
  async finishSetup(storeId) {
    const r = run(() => commit((s) => L.setSetupLocked(s, getUserId(), storeId, true)), tr("toasts.setupFinished"));
    return r.ok ? { ok: true, message: r.message } : r;
  },
  async reopenSetup(storeId) {
    const r = run(() => commit((s) => L.setSetupLocked(s, getUserId(), storeId, false)), tr("toasts.setupReopened"));
    return r.ok ? { ok: true, message: r.message } : r;
  },
  async setStoreMembers(storeId, ids) {
    const r = run(() => commit((s) => L.setStoreMembers(s, getUserId(), storeId, ids)), tr("toasts.staffUpdated"));
    return r.ok ? { ok: true, message: r.message } : r;
  },
  async listStores() {
    return { ok: true, data: getState().stores.map((s) => ({ id: s.id, name: s.name })) };
  },
  async listStoreItems(storeId) {
    if (!uuid.safeParse(storeId).success) return { ok: false, error: tr("errors.invalidStore") };
    const items = getState().items
      .filter((i) => i.store_id === storeId && !i.archived)
      .map((i) => L.withStatus(i) as unknown as Record<string, unknown>);
    return { ok: true, data: items };
  },
  async copyInventory(input) {
    const p = z.object({
      fromStoreId: uuid, toStoreId: uuid,
      itemIds: z.array(uuid).min(1).max(2000),
      includeQuantities: z.boolean().default(false),
    }).safeParse(input);
    if (!p.success || p.data.fromStoreId === p.data.toStoreId) {
      return { ok: false, error: tr("errors.invalidSelection") };
    }
    const { fromStoreId, toStoreId, itemIds, includeQuantities } = p.data;
    return run(() => commit((s) => {
      const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
      const keyOf = (r: { name: string; size?: string | null; color?: string | null }) =>
        [norm(r.name), norm(r.size), norm(r.color)].join("|");
      const target = s.items.filter((i) => i.store_id === toStoreId && !i.archived);
      const taken = new Set(target.map(keyOf));
      const takenSkus = new Set(target.map((r) => norm(r.sku)).filter(Boolean));
      const source = s.items.filter((i) => i.store_id === fromStoreId && !i.archived && itemIds.includes(i.id));
      const fresh = source.filter((r) => {
        if (taken.has(keyOf(r))) return false;
        taken.add(keyOf(r)); // within-batch dedupe
        return true;
      });
      const items = fresh.map((r) => {
        const keepSku = r.sku && !takenSkus.has(norm(r.sku)) ? r.sku : null;
        if (keepSku) takenSkus.add(norm(keepSku));
        return L.withStatus(L.createItem(s, getUserId(), {
          name: r.name, category: r.category, size: r.size, color: r.color,
          price_cents: r.price_cents, cost_cents: r.cost_cents,
          low_stock_threshold: r.low_stock_threshold,
          image_path: r.image_path, variant_image_path: r.variant_image_path,
          variation_image_path: r.variation_image_path,
          tags: r.tags, location: r.location, brand: r.brand,
          sku: keepSku,
          catalog_id: r.catalog_id ?? (r.catalog_id = crypto.randomUUID()),
          store_id: toStoreId,
          quantity: includeQuantities ? r.quantity : 0,
        } as Parameters<typeof L.createItem>[2]));
      });
      return { copied: fresh.length, skipped: source.length - fresh.length, items };
    }));
  },

  async listCatalog(storeId) {
    if (!uuid.safeParse(storeId).success) return { ok: false, error: tr("errors.invalidStore") };
    const st = getState();
    const keyOf = (r: { name: string; size?: string | null; color?: string | null; catalog_id?: string | null }) =>
      r.catalog_id ?? [r.name, r.size ?? "", r.color ?? ""].map((v) => v.trim().toLowerCase()).join("|");
    const storeName = new Map(st.stores.map((x) => [x.id, x.name]));
    const mine = new Set(st.items.filter((i) => i.store_id === storeId && !i.archived).map(keyOf));
    const byKey = new Map<string, import("@/lib/types").CatalogEntry>();
    for (const i of st.items.filter((x) => !x.archived)) {
      const k = keyOf(i);
      if (mine.has(k)) continue;
      const carried = storeName.get(i.store_id) ?? "";
      const entry = byKey.get(k);
      if (entry) { if (carried && !entry.carriedBy.includes(carried)) entry.carriedBy.push(carried); continue; }
      byKey.set(k, {
        sourceItemId: i.id, catalog_id: i.catalog_id ?? null, name: i.name,
        size: i.size, color: i.color, price_cents: i.price_cents,
        image_path: i.image_path, carriedBy: carried ? [carried] : [],
      });
    }
    return { ok: true, data: [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name)) };
  },
  async addFromCatalog(input) {
    const p = z.object({
      toStoreId: uuid,
      entries: z.array(z.object({ sourceItemId: uuid, quantity: z.coerce.number().int().min(0).max(100000) })).min(1).max(500),
    }).safeParse(input);
    if (!p.success) return invalid(p.error);
    const { toStoreId, entries } = p.data;
    return run(() => commit((s) => {
      const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
      const keyOf = (r: { name: string; size?: string | null; color?: string | null; catalog_id?: string | null }) =>
        r.catalog_id ?? [norm(r.name), norm(r.size), norm(r.color)].join("|");
      const target = s.items.filter((i) => i.store_id === toStoreId && !i.archived);
      const mine = new Set(target.map(keyOf));
      const takenSkus = new Set(target.map((r) => norm(r.sku)).filter(Boolean));
      const items = [];
      for (const e of entries) {
        const r = s.items.find((i) => i.id === e.sourceItemId && !i.archived);
        if (!r || r.store_id === toStoreId || mine.has(keyOf(r))) continue;
        mine.add(keyOf(r)); // within-batch dedupe
        const keepSku = r.sku && !takenSkus.has(norm(r.sku)) ? r.sku : null;
        if (keepSku) takenSkus.add(norm(keepSku));
        items.push(L.withStatus(L.createItem(s, getUserId(), {
          name: r.name, category: r.category, size: r.size, color: r.color,
          price_cents: r.price_cents, cost_cents: r.cost_cents,
          low_stock_threshold: r.low_stock_threshold,
          image_path: r.image_path, variant_image_path: r.variant_image_path,
          variation_image_path: r.variation_image_path,
          tags: r.tags, location: r.location, brand: r.brand,
          sku: keepSku,
          catalog_id: r.catalog_id ?? (r.catalog_id = crypto.randomUUID()),
          store_id: toStoreId, quantity: e.quantity,
        } as Parameters<typeof L.createItem>[2])));
      }
      return { added: items.length, skipped: entries.length - items.length, items };
    }));
  },

  // Card terminals need a real backend (provider webhooks): not available in the browser demo.
  async getDaySummary() { return { ok: false, error: tr("closing.notInDemo") }; },
  async closeDay() { return { ok: false, error: tr("closing.notInDemo") }; },
  async getSaleChangeData() { return { ok: false, error: tr("saleChange.notInDemo") }; },
  async exchangeSale() { return { ok: false, error: tr("saleChange.notInDemo") }; },
  async requestSaleExchange() { return { ok: false, error: tr("saleChange.notInDemo") }; },
  async refundSale() { return { ok: false, error: tr("saleChange.notInDemo") }; },
  async importCardReport() { return { ok: false, error: tr("cardImport.notInDemo") }; },
  async createPiece(input) {
    const p = newPieceSchema.safeParse(input);
    if (!p.success) return invalid(p.error);
    const v = p.data;
    const category = v.category ? storedCategory(v.category) : null;
    return run(() => commit((s) => {
      let name = v.title;
      const taken = (n: string) => s.items.some((i) => i.store_id === v.store_id && !i.archived && i.name.trim().toLowerCase() === n.toLowerCase() && !i.size && !i.color);
      if (!name) {
        const prefix = `${pieceWord(category, clientLang())} #`;
        const nums = s.items.filter((i) => i.name.startsWith(prefix)).map((i) => Number(i.name.slice(prefix.length)) || 0);
        name = `${prefix}${Math.max(0, ...nums) + 1}`;
      } else if (taken(name)) {
        // Same title already in the store: "Wool coat #2".
        let k = 2;
        while (taken(`${v.title} #${k}`)) k++;
        name = `${v.title} #${k}`;
      }
      const item = L.createItem(s, getUserId(), {
        store_id: v.store_id, name, category, sku: v.sku ?? null, size: null, color: null, price_cents: v.price_cents,
        cost_cents: v.cost_cents, quantity: v.quantity, low_stock_threshold: 0, image_path: v.image_path,
        variant_image_path: null, variation_image_path: null, tags: v.tags ?? [], location: v.location ?? null, brand: v.brand ?? null,
      });
      return { id: item.id, name: item.name, sku: item.sku, item: L.withStatus(item) };
    }));
  },
  async getTagOptions() {
    const u = me();
    return { ok: true, data: (getState().tagOptions ?? []).filter((o) => o.business_id === u?.business_id).map(({ id, grp, name }) => ({ id, grp, name })) };
  },
  async addTagOption(input) {
    const grp = input.grp?.trim().replace(/\s+/g, " ").slice(0, 40);
    const name = input.name?.trim().replace(/\s+/g, " ").slice(0, 40);
    const u = me();
    if (!grp || !name || !u) return { ok: false, error: tr("tags.invalid") };
    const same = (getState().tagOptions ?? []).find((o) => o.business_id === u.business_id
      && o.grp.toLowerCase() === grp.toLowerCase() && o.name.toLowerCase() === name.toLowerCase());
    if (same) return { ok: true, data: { id: same.id, grp: same.grp, name: same.name } };
    const row = { id: crypto.randomUUID(), business_id: u.business_id, grp, name, created_at: new Date().toISOString() };
    return run(() => commit((s) => { s.tagOptions = [...(s.tagOptions ?? []), row]; return { id: row.id, grp, name }; }));
  },
  async removeTagOption(id) {
    const u = me();
    if (!L.isOwner(u)) return { ok: false, error: tr("errors.OWNER_ONLY") };
    const r = run(() => commit((s) => { s.tagOptions = (s.tagOptions ?? []).filter((o) => !(o.id === id && o.business_id === u!.business_id)); }));
    return r.ok ? { ok: true } : r;
  },
  async setStoreType(type, storeId) {
    const u = me();
    if (!L.isOwner(u) || !STORE_TYPES.includes(type)) return { ok: false, error: tr("errors.OWNER_ONLY") };
    const r = run(() => commit((s) => {
      const st = s.stores.find((x) => x.id === storeId && x.business_id === u!.business_id);
      if (st) st.store_type = type;
      // The default for new stores follows the first store only.
      const first = s.stores.filter((x) => x.business_id === u!.business_id).sort((a, c) => a.created_at.localeCompare(c.created_at))[0];
      const b = s.businesses.find((x) => x.id === u!.business_id);
      if (b && (!st || st.id === first?.id)) b.store_type = type;
    }), tr("storeType.saved"));
    return r.ok ? { ok: true, message: r.message } : r;
  },
  async createRackPhoto(input) {
    const p = newRackPhotoSchema.safeParse(input);
    const u = me();
    if (!p.success || !u) return { ok: false, error: tr("errors.invalidInput") };
    const st = getState().stores.find((s) => s.id === p.data.store_id && s.business_id === u.business_id);
    if (!st) return { ok: false, error: tr("errors.invalidStore") };
    const row = { id: crypto.randomUUID(), business_id: u.business_id, ...p.data, spots: [], created_by: u.id, created_at: new Date().toISOString() };
    return run(() => commit((s) => { s.rackPhotos = [...(s.rackPhotos ?? []), row]; return { id: row.id }; }));
  },
  async saveRackSpots({ id, spots }) {
    const p = rackSpotsSchema.safeParse(spots);
    const u = me();
    if (!p.success || !u) return { ok: false, error: tr("errors.invalidInput") };
    const st = getState();
    const photo = (st.rackPhotos ?? []).find((x) => x.id === id && x.business_id === u.business_id);
    if (!photo) return { ok: false, error: tr("errors.invalidRequest") };
    if (p.data.some((sp) => !st.items.some((i) => i.id === sp.item_id && i.store_id === photo.store_id))) return { ok: false, error: tr("errors.ITEM_NOT_FOUND") };
    const r = run(() => commit((s) => { const ph = (s.rackPhotos ?? []).find((x) => x.id === id); if (ph) ph.spots = p.data; }));
    return r.ok ? { ok: true } : r;
  },
  async deleteRackPhoto(id) {
    const u = me();
    if (!u) return { ok: false, error: tr("errors.NOT_AUTHENTICATED") };
    const photo = (getState().rackPhotos ?? []).find((x) => x.id === id && x.business_id === u.business_id);
    if (!photo || (!L.isOwner(u) && photo.created_by !== u.id)) return { ok: false, error: tr("errors.OWNER_ONLY") };
    const r = run(() => commit((s) => { s.rackPhotos = (s.rackPhotos ?? []).filter((x) => x.id !== id); }), tr("racks.deleted"));
    return r.ok ? { ok: true, message: r.message } : r;
  },
  async createInvite() { return { ok: false, error: tr("invites.notInDemo") }; },
  async revokeInvite() { return { ok: false, error: tr("invites.notInDemo") }; },
  async getReceiptSettings() { return { ok: false, error: tr("receipts.notInDemo") }; },
  async saveReceiptSettings() { return { ok: false, error: tr("receipts.notInDemo") }; },
  async testMorning() { return { ok: false, error: tr("receipts.notInDemo") }; },
  async issueReceiptFor() { return { ok: false, error: tr("receipts.notInDemo") }; },
  async receiptsEnabled() { return { ok: true, data: { enabled: false, auto: false } }; },
  async getPaymentOptions() { return { ok: true, data: { simulator: false, ready: false } }; },
  async quickAddTerminal() { return { ok: false, error: tr("payments.notInDemo") }; },
  async connectProvider() { return { ok: false, error: tr("payments.notInDemo") }; },
  async addTerminal() { return { ok: false, error: tr("payments.notInDemo") }; },
  async updateTerminal() { return { ok: false, error: tr("payments.notInDemo") }; },
  async removeTerminal() { return { ok: false, error: tr("payments.notInDemo") }; },
  async listTerminals() { return { ok: true, data: [] }; },
  async createPaymentRequest() { return { ok: false, error: tr("payments.notInDemo") }; },
  async getPaymentRequest() { return { ok: false, error: tr("payments.notInDemo") }; },
  async cancelPaymentRequest() { return { ok: true }; },
  async assignPaymentEvent() { return { ok: false, error: tr("payments.notInDemo") }; },
  async dismissPaymentEvent() { return { ok: false, error: tr("payments.notInDemo") }; },
  async setSaleProof(input) {
    const p = z.object({ saleId: uuid, proofPath: z.string().max(400_000).nullable() }).safeParse(input);
    if (!p.success) return invalid(p.error);
    const r = run(() => commit((s) => L.setSaleProof(s, getUserId(), p.data.saleId, p.data.proofPath)),
      p.data.proofPath ? tr("proof.saved") : tr("proof.removed"));
    return r.ok ? { ok: true, message: r.message } : r;
  },
  async voidSale(saleId) {
    const r = run(() => commit((s) => L.voidSale(s, getUserId(), saleId)), tr("toasts.saleVoided"));
    return r.ok ? { ok: true, message: r.message } : r;
  },
  async requestVoid(saleId, reason) {
    const r = run(() => commit((s) => { L.requestApproval(s, getUserId(), "void_sale", saleId, reason); }), tr("toasts.voidRequested"));
    return r.ok ? { ok: true, message: r.message } : r;
  },
  async decideApproval(id, approve, note) {
    // Named clash rejection before deciding: the request stays pending.
    if (approve) {
      const st = getState();
      const req = st.approvals.find((r) => r.id === id && r.status === "pending");
      const item = req?.kind === "edit_item" && req.item_id
        ? st.items.find((i) => i.id === req.item_id) : undefined;
      const changes = (req?.changes ?? {}) as Record<string, unknown>;
      if (item && ("name" in changes || "size" in changes || "color" in changes)) {
        const wholeProduct = !!(changes._rename_product || changes._product_wide);
        const rows = "name" in changes ? L.nameRows(st, item, wholeProduct) : [item];
        const newName = typeof changes.name === "string" ? changes.name : item.name;
        const err = clashError(rows.map((r) => r.id === item.id
          ? {
              id: r.id, store_id: r.store_id, currentName: r.name, name: newName,
              size: "size" in changes ? changes.size as string | null : r.size,
              color: "color" in changes ? changes.color as string | null : r.color,
              changed: normIdentity(newName) !== normIdentity(r.name)
                || ("size" in changes && normIdentity(changes.size as string | null) !== normIdentity(r.size))
                || ("color" in changes && normIdentity(changes.color as string | null) !== normIdentity(r.color)),
            }
          : {
              id: r.id, store_id: r.store_id, currentName: r.name, name: newName,
              size: r.size, color: r.color,
              changed: normIdentity(newName) !== normIdentity(r.name),
            }));
        if (err) return err;
      }
    }
    const r = run(() => commit((s) => L.decideApproval(s, getUserId(), id, approve, note)), approve ? tr("toasts.approved") : tr("toasts.rejected"));
    if (!r.ok && r.error === tr("errors.OUT_OF_STOCK")) return { ok: false, error: tr("errors.approvalStockChanged") };
    return r.ok ? { ok: true, message: r.message } : r;
  },

  async createEmployee(input) {
    const p = createEmployeeSchema.safeParse(input);
    if (!p.success) return invalid(p.error);
    const username = p.data.email ? undefined
      : `${p.data.full_name.trim().split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9]/g, "") || "employee"}.demo`;
    const code = username ? String(Math.floor(100000 + Math.random() * 900000)) : undefined;
    const password_hash = await hashPassword(p.data.password ?? code ?? "");
    const r = run(() => commit((s) => L.createEmployee(s, getUserId(),
      { ...p.data, email: p.data.email ?? `${username}@users.binventory.dev`, password_hash })),
      tr("toasts.employeeCreated", { name: p.data.full_name, email: username ?? p.data.email }));
    return r.ok ? { ok: true, message: r.message, data: username && code ? { username, code } : undefined } : r;
  },
  async resetEmployeeCode() {
    return { ok: true, data: { username: "employee.demo", code: String(Math.floor(100000 + Math.random() * 900000)) } };
  },
  async updateEmployee(input) {
    const p = updateEmployeeSchema.safeParse(input);
    if (!p.success) return invalid(p.error);
    const r = run(() => commit((s) => L.updateEmployee(s, getUserId(), p.data)), tr("toasts.employeeUpdated"));
    return r.ok ? { ok: true, message: r.message } : r;
  },
  async setEmployeeActive(id, active) {
    const r = run(() => commit((s) => L.setEmployeeActive(s, getUserId(), id, active)), active ? tr("toasts.employeeReactivated") : tr("toasts.employeeDeactivated"));
    return r.ok ? { ok: true, message: r.message } : r;
  },

  async updateMySettings(input) {
    const p = settingsSchema.safeParse(input);
    if (!p.success) return invalid(p.error);
    const r = run(() => commit((s) => L.updateMySettings(s, getUserId(), p.data)), tr("toasts.settingsSaved"));
    return r.ok ? { ok: true, message: r.message } : r;
  },

  async clockIn(storeId) {
    const r = run(() => commit((s) => L.clockIn(s, getUserId(), storeId)), tr("toasts.clockedIn"));
    return r.ok ? { ok: true, message: r.message } : r;
  },
  async setOpeningFloat(cents) {
    const r = run(() => commit((s) => L.setOpeningFloat(s, getUserId(), cents)), tr("clock.floatSaved"));
    return r.ok ? { ok: true, message: r.message } : r;
  },
  async clockOut() {
    const r = run(() => commit((s) => L.clockOut(s, getUserId())), tr("toasts.clockedOut"));
    return r.ok ? { ok: true, message: r.message } : r;
  },
  async saveTimeEntry(input) {
    const p = timeEntrySchema.safeParse(input);
    if (!p.success) return invalid(p.error);
    const r = run(() => commit((s) => L.saveShift(s, getUserId(), p.data)), p.data.id ? tr("toasts.shiftUpdated") : tr("toasts.shiftAdded"));
    if (!r.ok && r.error === tr("errors.duplicate")) return { ok: false, error: tr("errors.openShiftExists") };
    return r.ok ? { ok: true, message: r.message } : r;
  },
  async deleteTimeEntry(id) {
    const r = run(() => commit((s) => L.deleteShift(s, getUserId(), id)), tr("toasts.shiftDeleted"));
    return r.ok ? { ok: true, message: r.message } : r;
  },
};

/** Same safety as the server actions: never throws into the UI. */
export const demoActions: AppActions = safeActions(rawDemoActions);
