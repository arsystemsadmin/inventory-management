"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireOwner } from "@/lib/auth";
import { friendlyError } from "@/lib/errors";
import type { ActionResult, CatalogEntry } from "@/lib/types";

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
  const { data: first } = await supabase.from("stores").select("*").order("created_at").limit(1).maybeSingle();
  const { data: biz } = first ? { data: null } : await supabase.from("businesses").select("*").single();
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

/** Items of one store, for the copy-inventory picker. RLS scopes the read. */
async function listStoreItemsImpl(storeId: string): Promise<ActionResult<Record<string, unknown>[]>> {
  const tr = await getTr();
  if (!z.string().uuid().safeParse(storeId).success) return { ok: false, error: tr("errors.invalidStore") };
  const supabase = await createClient();
  const { data, error } = await supabase.from("items_with_status").select("*")
    .eq("store_id", storeId).eq("archived", false).order("name");
  if (error) return { ok: false, error: friendlyError(error, tr) };
  return { ok: true, data: (data ?? []) as Record<string, unknown>[] };
}

/**
 * Copies selected items from one store into another (the shop's main
 * inventory into a new store). Prices, photos and details come along;
 * quantities start at 0 unless includeQuantities. Items already in the
 * target store (same name + size + color) are skipped, never duplicated.
 */
async function copyInventoryImpl(input: unknown): Promise<ActionResult<{ copied: number; skipped: number }>> {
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
  const [{ data: source }, { data: target }] = await Promise.all([
    supabase.from("items").select("*").eq("store_id", fromStoreId).eq("archived", false).in("id", itemIds),
    supabase.from("items").select("name, size, color, sku").eq("store_id", toStoreId).eq("archived", false),
  ]);
  if (!source?.length) return { ok: false, error: tr("errors.invalidSelection") };
  const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
  const keyOf = (r: { name: string; size?: string | null; color?: string | null }) =>
    [norm(r.name), norm(r.size), norm(r.color)].join("|");
  const taken = new Set((target ?? []).map(keyOf));
  const takenSkus = new Set((target ?? []).map((r) => norm(r.sku)).filter(Boolean));
  const fresh = source.filter((r) => !taken.has(keyOf(r)));
  const skipped = source.length - fresh.length;
  if (!fresh.length) return { ok: true, data: { copied: 0, skipped }, message: tr("stores.copySkipped", { count: skipped }) };
  const rows = fresh.map((r) => {
    const rest = { ...(r as Record<string, unknown>) };
    // Link the copy to its source in the catalog (migration 34). Rows from
    // before the backfill get a fresh id, written back to the source too.
    if ("catalog_id" in rest && !rest.catalog_id) {
      rest.catalog_id = crypto.randomUUID();
      void supabase.from("items").update({ catalog_id: rest.catalog_id }).eq("id", r.id);
    }
    delete rest.id; delete rest.created_at; delete rest.updated_at;
    return {
      ...rest,
      business_id: owner.business_id,
      store_id: toStoreId,
      quantity: includeQuantities ? (r.quantity as number) : 0,
      // A code already used in the target store would clash; leave it blank.
      sku: r.sku && takenSkus.has(norm(r.sku as string)) ? null : r.sku,
      archived: false,
    };
  });
  const { error } = await supabase.from("items").insert(rows);
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidatePath("/inventory");
  revalidatePath("/stores", "layout");
  revalidatePath("/dashboard");
  return { ok: true, data: { copied: rows.length, skipped } };
}

const catalogKey = (r: { name: string; size?: string | null; color?: string | null; catalog_id?: string | null }) =>
  r.catalog_id ?? [r.name, r.size ?? "", r.color ?? ""].map((v) => v.trim().toLowerCase()).join("|");

/**
 * The shop catalog for one store: variations other stores carry that this
 * store doesn't yet. One entry per variation, however many stores carry it.
 */
async function listCatalogImpl(storeId: string): Promise<ActionResult<CatalogEntry[]>> {
  const tr = await getTr();
  if (!z.string().uuid().safeParse(storeId).success) return { ok: false, error: tr("errors.invalidStore") };
  const supabase = await createClient();
  const [{ data: items, error }, { data: stores }] = await Promise.all([
    supabase.from("items").select("*").eq("archived", false).order("name").limit(5000),
    supabase.from("stores").select("id, name"),
  ]);
  if (error) return { ok: false, error: friendlyError(error, tr) };
  const storeName = new Map((stores ?? []).map((x) => [x.id, x.name]));
  const rows = (items ?? []) as Record<string, unknown>[];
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
 * propagate; quantities and sales stay per store.
 */
async function addFromCatalogImpl(input: unknown): Promise<ActionResult<{ added: number; skipped: number }>> {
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
  const [{ data: source }, { data: target }] = await Promise.all([
    supabase.from("items").select("*").eq("archived", false)
      .in("id", entries.map((e) => e.sourceItemId)),
    supabase.from("items").select("*").eq("store_id", toStoreId).eq("archived", false),
  ]);
  if (!source?.length) return { ok: false, error: tr("errors.invalidSelection") };
  const qtyById = new Map(entries.map((e) => [e.sourceItemId, e.quantity]));
  const mine = new Set((target ?? []).map((r) => catalogKey(r as never)));
  const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
  const takenSkus = new Set((target ?? []).map((r) => norm(r.sku as string)).filter(Boolean));
  const fresh = (source as Record<string, unknown>[])
    .filter((r) => r.store_id !== toStoreId && !mine.has(catalogKey(r as never)));
  const skipped = entries.length - fresh.length;
  if (!fresh.length) return { ok: true, data: { added: 0, skipped } };
  const rows = fresh.map((r) => {
    const rest = { ...r };
    delete rest.id; delete rest.created_at; delete rest.updated_at;
    if ("catalog_id" in rest && !rest.catalog_id) {
      rest.catalog_id = crypto.randomUUID();
      void supabase.from("items").update({ catalog_id: rest.catalog_id }).eq("id", r.id as string);
    }
    return {
      ...rest, business_id: owner.business_id, store_id: toStoreId,
      quantity: qtyById.get(r.id as string) ?? 0,
      sku: r.sku && takenSkus.has(norm(r.sku as string)) ? null : r.sku,
      archived: false,
    };
  });
  const { error } = await supabase.from("items").insert(rows);
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidatePath("/inventory");
  revalidatePath("/stores", "layout");
  revalidatePath("/dashboard");
  return { ok: true, data: { added: rows.length, skipped } };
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
