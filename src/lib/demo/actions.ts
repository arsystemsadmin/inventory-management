"use client";

import { z } from "zod";
import { friendlyError, validationMessage } from "@/lib/errors";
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
import { catalogKeyOf, catalogKeysOf, dedupeCreateRows } from "@/lib/catalog";
import { normalizeIdentity } from "@/lib/normalize";
import type { CreateCardResult, StoreOutcome } from "@/lib/types";
import { altFields } from "@/lib/alt-name";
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
const invalid = (e: z.ZodError) => ({ ok: false as const, error: validationMessage(e, tr) });

/**
 * Idempotent request (F-14), demo twin of migration 38: the result is
 * stored in the same commit as the write, and a retry with the same
 * request id replays it instead of selling/adding twice.
 */
function once<T>(requestId: string | undefined, fn: (s: Parameters<Parameters<typeof commit>[0]>[0]) => T, message?: string): ActionResult<T> {
  return run(() => commit((s) => {
    if (requestId && s.clientRequests && requestId in s.clientRequests) {
      return structuredClone(s.clientRequests[requestId]) as T;
    }
    const result = fn(s);
    if (requestId) {
      s.clientRequests = { ...(s.clientRequests ?? {}), [requestId]: structuredClone(result) };
    }
    return result;
  }), message);
}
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
 * Demo twin of the server createItems core (REQ-2): per-store partial
 * success, existing variations skipped/reported per store, employee
 * member stores only, shared catalog_id, alt names stored.
 */
function createItemsDemo(input: unknown): CreateCardResult {
  const p = newItemsSchema.safeParse(input);
  if (!p.success) return { ok: false, error: validationMessage(p.error, tr) };
  const deduped = dedupeCreateRows(p.data);
  const norm = normalizeIdentity;
  const st = getState();
  const u = me();
  const storeName = new Map(st.stores.map((x) => [x.id, x.name]));
  const perStore = new Map<string, StoreOutcome>();
  const outcome = (storeId: string) => {
    let o = perStore.get(storeId);
    if (!o) {
      o = { storeId, storeName: storeName.get(storeId) ?? "", added: 0, skipped: [] };
      perStore.set(storeId, o);
    }
    return o;
  };
  const labelOf = (r: (typeof deduped.rows)[number]) => variantLabel(r.size, r.color) || r.name;
  for (const r of deduped.rows) outcome(r.store_id);
  const memberRows = deduped.rows.filter((r) => u && L.canAccessStore(st, u, r.store_id));
  for (const r of deduped.rows) {
    if (!memberRows.includes(r)) outcome(r.store_id).failed = tr("stores.onlyYourStores");
  }
  if (!memberRows.length) return { ok: false, error: tr("stores.onlyYourStores") };
  const keyOf = (r: { store_id: string; name: string; size?: string | null; color?: string | null }) =>
    [r.store_id, norm(r.name), norm(r.size), norm(r.color)].join("|");
  const taken = new Set(st.items.map(keyOf)); // archived copies skip too
  const landedIds = new Set(st.items.map((i) => i.id));
  const isSkipped = (r: (typeof deduped.rows)[number]) =>
    taken.has(keyOf(r)) || (!!r.id && landedIds.has(r.id));
  let fresh = memberRows.filter((r) => !isSkipped(r));
  const skippedRows = memberRows.filter(isSkipped);
  for (const r of skippedRows) outcome(r.store_id).skipped.push(labelOf(r));
  const skipped = skippedRows.map(labelOf);
  const takenSkus = new Set(st.items.filter((i) => !i.archived)
    .map((i) => `${i.store_id}|${norm(i.sku)}`).filter((k) => !k.endsWith("|")));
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
  const outcomes = () => [...perStore.values()];
  const anyFailed = () => outcomes().some((o) => o.failed);
  if (!fresh.length) {
    const items = st.items
      .filter((i) => skippedRows.some((r) => keyOf(r) === keyOf(i) || r.id === i.id))
      .map((i) => L.withStatus(i));
    if (anyFailed() && !skippedRows.length) {
      return { ok: false, error: outcomes().find((o) => o.failed)?.failed ?? tr("errors.invalidInput") };
    }
    return {
      ok: true, added: 0, skipped, items, alreadySaved: !anyFailed(),
      perStore: outcomes(), partial: anyFailed() || undefined,
    };
  }
  const catalogByKey = new Map<string, string>();
  for (const i of st.items) {
    if (i.catalog_id) catalogByKey.set([norm(i.name), norm(i.size), norm(i.color)].join("|"), i.catalog_id);
  }
  const linked = fresh.map((row) => {
    const k = [norm(row.name), norm(row.size), norm(row.color)].join("|");
    if (!catalogByKey.has(k)) catalogByKey.set(k, crypto.randomUUID());
    const alt = row.alt_name !== undefined
      ? altFields(row.name, row.alt_name ?? "", clientLang()) : {};
    return { ...row, ...alt, catalog_id: row.catalog_id ?? catalogByKey.get(k) };
  });
  const items: ReturnType<typeof L.withStatus>[] = [];
  for (const row of linked) {
    const r = run(() => commit((draft) =>
      L.withStatus(L.createItem(draft, getUserId(), row as Parameters<typeof L.createItem>[2]))));
    if (r.ok && r.data) {
      items.push(r.data);
      outcome(row.store_id).added++;
    } else if (!r.ok) {
      outcome(row.store_id).failed = r.error;
      outcome(row.store_id).skipped.push(labelOf(row));
    }
  }
  // Alt name is product-level: land it on existing rows too.
  const altRow = fresh.find((r) => r.alt_name !== undefined);
  if (altRow && items.length) {
    const alt = altFields(altRow.name, altRow.alt_name ?? "", clientLang());
    commit((draft) => {
      for (const i of draft.items) {
        if (norm(i.name) === norm(altRow.name)) Object.assign(i, alt);
      }
    });
  }
  if (!items.length && anyFailed() && !skippedRows.length) {
    return { ok: false, error: outcomes().find((o) => o.failed)?.failed ?? tr("errors.invalidInput") };
  }
  return {
    ok: true, added: items.length, skipped, items,
    perStore: outcomes(), partial: anyFailed() || undefined,
  };
}

/** Same signatures as the server actions; runs the browser rules against localStorage. */
const rawDemoActions: AppActions = {
  async sellItem(input) {
    const p = z.object({ itemId: uuid, quantity: qty, payment: paymentSchema.optional(), proofPath, requestId: uuid.optional() }).safeParse(input);
    if (!p.success) return invalid(p.error);
    return once(p.data.requestId, (s) => L.sellItem(s, getUserId(), p.data.itemId, p.data.quantity, undefined, p.data.payment, p.data.proofPath ?? null));
  },
  async sellCart(input) {
    const p = cartSchema.safeParse(input);
    if (!p.success) return invalid(p.error);
    return once(p.data.requestId, (s) => L.sellCart(s, getUserId(), p.data.lines, p.data.payment, p.data.proofPath ?? null));
  },
  async createItem(input) {
    const p = newItemSchema.safeParse(input);
    if (!p.success) return invalid(p.error);
    const already = !!p.data.id && getState().items.some((i) => i.id === p.data.id);
    const alt = p.data.alt_name !== undefined
      ? altFields(p.data.name, p.data.alt_name ?? "", clientLang()) : {};
    const r = run(() => commit((s) => { L.createItem(s, getUserId(), { ...p.data, ...alt }); }),
      already ? tr("bulk.alreadySaved") : tr("toasts.itemAdded"));
    return r.ok ? { ok: true, message: r.message } : r;
  },
  async createItems(input) {
    const result = createItemsDemo(input);
    if (!result.ok) return result;
    const lines = (result.perStore ?? [])
      .filter((o) => o.added || o.skipped.length || o.failed)
      .map((o) => o.failed
        ? tr("stores.outcomeFailed", { name: o.storeName, reason: o.failed })
        : o.skipped.length
          ? tr("stores.outcomeSkipped", { name: o.storeName, list: o.skipped.join(", ") })
          : tr("stores.outcomeAdded", { name: o.storeName, count: o.added }));
    const multi = (result.perStore ?? []).length > 1;
    return {
      ok: true as const,
      data: {
        added: result.added, skipped: result.skipped, items: result.items,
        alreadySaved: result.alreadySaved, perStore: result.perStore, partial: result.partial,
      },
      message: result.alreadySaved
        ? tr("bulk.alreadySaved")
        : multi ? lines.join(" · ")
          : result.skipped.length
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
    if ("alt_name" in approvalDiff) {
      Object.assign(approvalDiff, altFields(
        typeof approvalDiff.name === "string" ? approvalDiff.name : item.name,
        (approvalDiff.alt_name as string | null) ?? "", clientLang()));
    } else if (typeof approvalDiff.name === "string"
      && normIdentity(approvalDiff.name) !== normIdentity(item.name)) {
      Object.assign(approvalDiff, { alt_name: null, alt_lang: null, alt_source: null });
    }
    // Pre-flight the rename/size/color across every affected store, so a
    // clash is rejected with nothing changed (also before filing approval).
    if ("name" in approvalDiff || "size" in approvalDiff || "color" in approvalDiff) {
      const st = getState();
      const rows = ("name" in approvalDiff
        ? L.nameRows(st, item, !!renameProduct)
        : [item]).filter((r) => !r.archived);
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
    const archivedSiblings = st.items.filter((i) => i.archived && i.store_id === storeId
      && normIdentity(i.name) === normIdentity(name));
    const targets = [...new Map(
      [...origin, ...L.catalogCopies(st, origin), ...archivedSiblings].map((r) => [r.id, r])).values()];
    const liveTargets = targets.filter((r) => !r.archived);
    const parsed = itemFields.partial().safeParse(changes ?? {});
    if (!parsed.success) return invalid(parsed.error);
    const PRODUCT_FIELDS = ["name", "category", "image_path", "price_cents", "cost_cents", "low_stock_threshold", "brand", "tags", "alt_name", "alt_lang", "alt_source"];
    const all = Object.fromEntries(Object.entries(parsed.data)
      .filter(([k, v]) => PRODUCT_FIELDS.includes(k) && v !== undefined)) as Record<string, string | number | string[] | null>;
    if (!Object.keys(all).length) return { ok: false, error: tr("errors.NO_CHANGES") };
    if ("alt_name" in all) {
      Object.assign(all, altFields(
        typeof all.name === "string" ? all.name : name,
        (all.alt_name as string | null) ?? "", clientLang()));
    } else if (typeof all.name === "string" && normIdentity(all.name) !== normIdentity(name)) {
      Object.assign(all, { alt_name: null, alt_lang: null, alt_source: null });
    }
    // Pre-flight the rename across every affected store (BIN-01/08).
    if (typeof all.name === "string") {
      const err = clashError(renameTargets(liveTargets, all.name));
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
      const targetIds = new Set(liveTargets.map((r) => r.id));
      if (st.approvals.some((r) => r.status === "pending" && r.kind === "edit_item"
        && r.item_id && targetIds.has(r.item_id))) {
        return { ok: false, error: tr("errors.REQUEST_ALREADY_PENDING") };
      }
      const r = run(() => commit((draft) => {
        for (const row of liveTargets) {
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
      for (const row of targets.filter((r) => r.archived)) {
        const target = draft.items.find((i) => i.id === row.id)!;
        const { low_stock_threshold: _t, ...sharedUniform } = uniform;
        void _t;
        Object.assign(target, sharedUniform);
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
    const p = z.object({ itemId: uuid, quantity: qty, requestId: uuid.optional() }).safeParse(input);
    if (!p.success) return invalid(p.error);
    return once(p.data.requestId, (s) => L.addStock(s, getUserId(), p.data.itemId, p.data.quantity),
      tr("toasts.stockAdded", { count: p.data.quantity }));
  },
  async removeStock(input) {
    const p = z.object({ itemId: uuid, quantity: qty, reason: z.string().max(500, "validation.fieldTooLong").optional() }).safeParse(input);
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
  async removeItem({ itemId, reason, scope }) {
    const u = me();
    const sc = scope ?? "variation-store";
    if (L.isOwner(u)) {
      const item = getState().items.find((i) => i.id === itemId);
      const store = getState().stores.find((x) => x.id === item?.store_id)?.name ?? "";
      const r = run(() => commit((s) => L.removeWithScope(s, getUserId(), itemId, sc)),
        sc.endsWith("everywhere")
          ? tr("actions.removedEverywhere")
          : tr("actions.removedFromStore", { store }));
      return r.ok
        ? { ok: true, data: { scope: sc, removedIds: r.data ?? [], requested: false }, message: r.message }
        : r;
    }
    const r = run(() => commit((s) => {
      L.requestApproval(s, getUserId(), "archive_item", itemId, reason,
        sc === "variation-store" ? null : { scope: sc });
    }), tr("toasts.archiveRequested"));
    return r.ok
      ? { ok: true, data: { scope: sc, removedIds: [], requested: true }, message: r.message }
      : r;
  },
  async removeScopePreview(itemId) {
    const st = getState();
    const item = st.items.find((i) => i.id === itemId);
    if (!item) return { ok: false, error: tr("errors.ITEM_NOT_FOUND") };
    const scopes = {} as import("@/lib/types").RemovePreview["scopes"];
    for (const scope of ["variation-store", "product-store", "variation-everywhere", "product-everywhere"] as const) {
      const rows = L.removeScopeRows(st, item, scope);
      scopes[scope] = { count: rows.length, units: rows.reduce((n, r) => n + r.quantity, 0) };
    }
    return {
      ok: true as const,
      data: { storeName: st.stores.find((x) => x.id === item.store_id)?.name ?? "", scopes },
    };
  },
  async restoreItem(itemId, opts) {
    const r = run(() => commit((s) => L.setArchived(s, getUserId(), itemId, false, opts)),
      tr("toasts.itemRestored"));
    if (!r.ok && r.error === tr("errors.BARCODE_CLASH")) {
      return { ok: false, error: tr("actions.barcodeClashRestore"), code: "BARCODE_CLASH" };
    }
    return r.ok ? { ok: true, message: r.message } : r;
  },

  async createStore(input) {
    const p = storeSchema.safeParse(input);
    if (!p.success) return invalid(p.error);
    const dup = L.visibleStores(getState(), me()).some((s) => normIdentity(s.name) === normIdentity(p.data.name));
    return run(() => commit((s) => L.saveStore(s, getUserId(), storeToRow(p.data))),
      dup ? `${tr("toasts.storeCreated")} ${tr("toasts.duplicateStoreName")}` : tr("toasts.storeCreated"));
  },
  async updateStore(storeId, input) {
    const p = storeSchema.safeParse(input);
    if (!p.success) return invalid(p.error);
    const dup = L.visibleStores(getState(), me()).some((s) => s.id !== storeId && normIdentity(s.name) === normIdentity(p.data.name));
    const r = run(() => commit((s) => L.saveStore(s, getUserId(), storeToRow(p.data), storeId)),
      dup ? `${tr("toasts.storeUpdated")} ${tr("toasts.duplicateStoreName")}` : tr("toasts.storeUpdated"));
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
    return { ok: true, data: L.visibleStores(getState(), me()).map((s) => ({ id: s.id, name: s.name })) };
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
    if (!L.isOwner(me())) return { ok: false, error: tr("errors.OWNER_ONLY") };
    return run(() => commit((s) => {
      const norm = normalizeIdentity;
      const target = s.items.filter((i) => i.store_id === toStoreId && !i.archived);
      const archivedTarget = s.items.filter((i) => i.store_id === toStoreId && i.archived);
      const taken = new Set(target.flatMap((r) => catalogKeysOf(r)));
      const takenSkus = new Set(target.map((r) => norm(r.sku)).filter(Boolean));
      const source = s.items.filter((i) => i.store_id === fromStoreId && !i.archived && itemIds.includes(i.id));
      const items: ReturnType<typeof L.withStatus>[] = [];
      const codeChanged: string[] = [];
      let skipped = 0;
      for (const r of source) {
        const keys = catalogKeysOf(r);
        if (keys.some((k) => taken.has(k))) { skipped++; continue; }
        keys.forEach((k) => taken.add(k));
        const archived = archivedTarget.find((a) =>
          catalogKeysOf(a).some((k) => keys.includes(k)));
        if (archived) {
          try {
            const before = archived.sku;
            if (r.catalog_id) archived.catalog_id = r.catalog_id;
            const restored = L.setArchived(s, getUserId(), archived.id, false, {
              quantity: includeQuantities ? r.quantity : 0, newCode: true,
            });
            if (restored.sku !== before) codeChanged.push(r.name);
            items.push(L.withStatus(restored));
          } catch { skipped++; }
          continue;
        }
        let keepSku = r.sku && !takenSkus.has(norm(r.sku)) ? r.sku : null;
        if (r.sku && !keepSku) { keepSku = L.newItemCode(); codeChanged.push(r.name); }
        if (keepSku) takenSkus.add(norm(keepSku));
        try {
          items.push(L.withStatus(L.createItem(s, getUserId(), {
            name: r.name, category: r.category, size: r.size, color: r.color,
            price_cents: r.price_cents, cost_cents: r.cost_cents,
            low_stock_threshold: r.low_stock_threshold,
            image_path: r.image_path, variant_image_path: r.variant_image_path,
            variation_image_path: r.variation_image_path,
            tags: r.tags, location: r.location, brand: r.brand,
            sku: keepSku,
            alt_name: r.alt_name ?? null, alt_lang: r.alt_lang ?? null, alt_source: r.alt_source ?? null,
            catalog_id: r.catalog_id ?? (r.catalog_id = crypto.randomUUID()),
            store_id: toStoreId,
            quantity: includeQuantities ? r.quantity : 0,
          } as Parameters<typeof L.createItem>[2])));
        } catch { skipped++; }
      }
      return { copied: items.length, skipped, items, codeChanged };
    }));
  },

  async listCatalog(storeId) {
    if (!uuid.safeParse(storeId).success) return { ok: false, error: tr("errors.invalidStore") };
    const st = getState();
    const storeName = new Map(st.stores.map((x) => [x.id, x.name]));
    const liveMine = st.items.filter((i) => i.store_id === storeId && !i.archived);
    const mine = new Set(liveMine.flatMap((i) => catalogKeysOf(i)));
    const takenSkus = new Set(liveMine.map((i) => normalizeIdentity(i.sku)).filter(Boolean));
    type Group = { live: typeof st.items; archived: typeof st.items };
    const groups = new Map<string, Group>();
    for (const i of st.items) {
      const keys = catalogKeysOf(i);
      const k = keys.find((key) => groups.has(key)) ?? catalogKeyOf(i);
      let g = groups.get(k);
      if (!g) { g = { live: [], archived: [] }; groups.set(k, g); }
      (i.archived ? g.archived : g.live).push(i);
      for (const key of keys) if (!groups.has(key)) groups.set(key, g);
    }
    const seen = new Set<Group>();
    const entries: import("@/lib/types").CatalogEntry[] = [];
    for (const g of groups.values()) {
      if (seen.has(g)) continue;
      seen.add(g);
      const all = [...g.live, ...g.archived];
      if (all.some((i) => i.store_id === storeId && !i.archived)) continue;
      if (liveMine.some((m) => catalogKeysOf(m).some((k) =>
        all.some((i) => catalogKeysOf(i).includes(k))))) continue;
      const liveElsewhere = g.live.filter((i) => i.store_id !== storeId);
      const myArchived = g.archived.find((i) => i.store_id === storeId);
      const source = liveElsewhere[0] ?? myArchived ?? g.archived[0];
      if (!source) continue;
      const removed = liveElsewhere.length === 0;
      const clashSku = myArchived?.sku ?? (removed ? null : source.sku);
      entries.push({
        sourceItemId: source.id, catalog_id: source.catalog_id ?? null, name: source.name,
        size: source.size, color: source.color, price_cents: source.price_cents,
        image_path: source.image_path,
        carriedBy: [...new Set(liveElsewhere.map((i) => storeName.get(i.store_id) ?? "").filter(Boolean))],
        alt_name: source.alt_name ?? null,
        removed: removed || undefined,
        archivedItemId: myArchived?.id,
        frozenQuantity: myArchived?.quantity,
        barcodeClash: !!(clashSku && takenSkus.has(normalizeIdentity(clashSku))) || undefined,
      });
    }
    void mine;
    return { ok: true, data: entries.sort((a, b) => a.name.localeCompare(b.name)) };
  },
  async addFromCatalog(input) {
    const p = z.object({
      toStoreId: uuid,
      entries: z.array(z.object({
        sourceItemId: uuid, quantity: z.coerce.number().int().min(0).max(100000),
        newCode: z.boolean().optional(),
      })).min(1).max(500),
    }).safeParse(input);
    if (!p.success) return invalid(p.error);
    const { toStoreId, entries } = p.data;
    if (!L.isOwner(me())) return { ok: false, error: tr("errors.OWNER_ONLY") };
    return run(() => commit((s) => {
      const norm = normalizeIdentity;
      const target = s.items.filter((i) => i.store_id === toStoreId && !i.archived);
      const archivedTarget = s.items.filter((i) => i.store_id === toStoreId && i.archived);
      const mine = new Set(target.flatMap((r) => catalogKeysOf(r)));
      const takenSkus = new Set(target.map((r) => norm(r.sku)).filter(Boolean));
      const items: ReturnType<typeof L.withStatus>[] = [];
      const clashes: string[] = [];
      const codeChanged: string[] = [];
      let skipped = 0;
      for (const e of entries) {
        const r = s.items.find((i) => i.id === e.sourceItemId);
        if (!r || (r.store_id === toStoreId && !r.archived)) { skipped++; continue; }
        const keys = catalogKeysOf(r);
        if (keys.some((k) => mine.has(k))) { skipped++; continue; }
        keys.forEach((k) => mine.add(k));
        const archived = r.store_id === toStoreId && r.archived
          ? r
          : archivedTarget.find((a) => catalogKeysOf(a).some((k) => keys.includes(k)));
        if (archived) {
          try {
            const before = archived.sku;
            if (r.catalog_id) archived.catalog_id = r.catalog_id;
            const restored = L.setArchived(s, getUserId(), archived.id, false, {
              quantity: e.quantity, newCode: e.newCode,
            });
            if (restored.sku !== before) codeChanged.push(r.name);
            items.push(L.withStatus(restored));
          } catch (err) {
            if (err instanceof L.DemoError && err.message === "BARCODE_CLASH") clashes.push(r.name);
            else skipped++;
          }
          continue;
        }
        if (r.sku && takenSkus.has(norm(r.sku)) && !e.newCode) { clashes.push(r.name); continue; }
        let keepSku = r.sku && !takenSkus.has(norm(r.sku)) ? r.sku : null;
        if (r.sku && !keepSku && e.newCode) { keepSku = L.newItemCode(); codeChanged.push(r.name); }
        if (keepSku) takenSkus.add(norm(keepSku));
        try {
          items.push(L.withStatus(L.createItem(s, getUserId(), {
            name: r.name, category: r.category, size: r.size, color: r.color,
            price_cents: r.price_cents, cost_cents: r.cost_cents,
            low_stock_threshold: r.low_stock_threshold,
            image_path: r.image_path, variant_image_path: r.variant_image_path,
            variation_image_path: r.variation_image_path,
            tags: r.tags, location: r.location, brand: r.brand,
            sku: keepSku,
            alt_name: r.alt_name ?? null, alt_lang: r.alt_lang ?? null, alt_source: r.alt_source ?? null,
            catalog_id: r.catalog_id ?? (r.catalog_id = crypto.randomUUID()),
            store_id: toStoreId, quantity: e.quantity,
          } as Parameters<typeof L.createItem>[2])));
        } catch { skipped++; }
      }
      return { added: items.length, skipped, items, clashes, codeChanged };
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
    const alt = v.alt_name !== undefined
      ? altFields(v.title || "", v.alt_name ?? "", clientLang()) : {};
    const result = run(() => commit((s) => {
      const u = L.currentUser(s, getUserId());
      const listings = (item: ReturnType<typeof L.createItem>) => {
        const others = [...new Set((v.store_ids ?? []).filter((id) => id !== v.store_id))];
        const perStore: StoreOutcome[] = [{
          storeId: v.store_id,
          storeName: s.stores.find((x) => x.id === v.store_id)?.name ?? "",
          added: 1, skipped: [],
        }];
        const items: ReturnType<typeof L.withStatus>[] = [];
        for (const storeId of others) {
          const outcome: StoreOutcome = {
            storeId, storeName: s.stores.find((x) => x.id === storeId)?.name ?? "",
            added: 0, skipped: [],
          };
          perStore.push(outcome);
          if (!u || !L.canAccessStore(s, u, storeId)) {
            outcome.failed = tr("stores.onlyYourStores");
            continue;
          }
          if (item.catalog_id && s.items.some((i) => i.store_id === storeId
            && i.catalog_id === item.catalog_id)) {
            outcome.skipped.push(item.name);
            continue;
          }
          let name = item.name;
          for (let n = 2; s.items.some((i) => i.store_id === storeId && !i.archived
            && normalizeIdentity(i.name) === normalizeIdentity(name) && !i.size && !i.color); n++) {
            name = `${item.name} #${n}`;
          }
          try {
            const listing = L.createItem(s, getUserId(), {
              store_id: storeId, name, category: item.category, sku: null, size: null, color: null,
              price_cents: item.price_cents, cost_cents: item.cost_cents, quantity: 0,
              low_stock_threshold: 0, image_path: item.image_path,
              variant_image_path: null, variation_image_path: null,
              tags: item.tags ?? [], location: null, brand: item.brand ?? null,
              catalog_id: item.catalog_id ?? null,
              alt_name: item.alt_name ?? null, alt_lang: item.alt_lang ?? null,
              alt_source: item.alt_source ?? null,
            });
            items.push(L.withStatus(listing));
            outcome.added = 1;
          } catch (e) {
            outcome.failed = e instanceof L.DemoError
              ? friendlyError({ message: e.message }, tr) : tr("errors.generic");
          }
        }
        return { items, perStore, partial: perStore.some((o) => o.failed) || undefined };
      };
      // Retry with the same client row id returns the same piece (F-14),
      // and still ensures the other-store listings exist.
      if (v.id) {
        const existing = s.items.find((i) => i.id === v.id);
        if (existing) {
          return {
            id: existing.id, name: existing.name, sku: existing.sku,
            item: L.withStatus(existing), ...listings(existing),
          };
        }
      }
      let name = v.title;
      const taken = (n: string) => s.items.some((i) => i.store_id === v.store_id && !i.archived && normalizeIdentity(i.name) === normalizeIdentity(n) && !i.size && !i.color);
      if (!name) {
        const prefix = `${pieceWord(category, clientLang())} #`;
        const nums = s.items.filter((i) => i.name.startsWith(prefix)).map((i) => Number(i.name.slice(prefix.length)) || 0);
        name = `${prefix}${Math.max(0, ...nums) + 1}`;
      } else if (taken(name)) {
        let k = 2;
        while (taken(`${v.title} #${k}`)) k++;
        name = `${v.title} #${k}`;
      }
      const item = L.createItem(s, getUserId(), {
        id: v.id, store_id: v.store_id, name, category, sku: v.sku ?? null, size: null, color: null, price_cents: v.price_cents,
        cost_cents: v.cost_cents, quantity: v.quantity, low_stock_threshold: 0, image_path: v.image_path,
        variant_image_path: null, variation_image_path: null, tags: v.tags ?? [], location: v.location ?? null, brand: v.brand ?? null,
        catalog_id: crypto.randomUUID(),
        ...(v.alt_name !== undefined
          ? altFields(name, v.alt_name ?? "", clientLang()) : {}),
      });
      void alt;
      return { id: item.id, name: item.name, sku: item.sku, item: L.withStatus(item), ...listings(item) };
    }));
    if (result.ok && result.data) {
      const listed = (result.data.perStore ?? [])
        .filter((o) => o.added && o.storeId !== v.store_id).map((o) => o.storeName);
      const failed = (result.data.perStore ?? []).filter((o) => o.failed);
      result.message = [
        tr("pieces.added", { name: result.data.name }),
        listed.length ? tr("pieces.addedToStores", { stores: listed.join(", ") }) : "",
        ...failed.map((o) => tr("stores.outcomeFailed", { name: o.storeName, reason: o.failed })),
      ].filter(Boolean).join(" ");
    }
    return result;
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
