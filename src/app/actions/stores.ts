"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireOwner } from "@/lib/auth";
import { friendlyError } from "@/lib/errors";
import type { ActionResult } from "@/lib/types";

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

// Failures are recorded in the developer error log (see src/lib/error-log.ts).
export const createStore = logged("createStore", createStoreImpl);
export const updateStore = logged("updateStore", updateStoreImpl);
export const finishSetup = logged("finishSetup", finishSetupImpl);
export const reopenSetup = logged("reopenSetup", reopenSetupImpl);
export const setStoreMembers = logged("setStoreMembers", setStoreMembersImpl);
