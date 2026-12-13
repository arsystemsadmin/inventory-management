"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/auth";
import { friendlyError } from "@/lib/errors";
import type { ActionResult } from "@/lib/types";
import { getTr } from "@/i18n/server";
import { logged } from "@/lib/error-log";
import { STORE_TYPES, type StoreType } from "@/lib/tags";
import { uuid } from "@/lib/validation";

export type TagOption = { id: string; grp: string; name: string };

/** Before the tags migration (27) runs, these read as "not set up yet". */
const missing = (code?: string) => ["PGRST202", "PGRST204", "PGRST205", "42P01", "42703"].includes(code ?? "");

/** The business's own tags (the built-in ones live in the app). */
async function getTagOptionsImpl(): Promise<ActionResult<TagOption[]>> {
  const tr = await getTr();
  const supabase = await createClient();
  const { data, error } = await supabase.from("tag_options").select("id, grp, name").order("created_at").limit(1000);
  if (error) return missing(error.code) ? { ok: true, data: [] } : { ok: false, error: friendlyError(error, tr) };
  return { ok: true, data: data ?? [] };
}

const tagText = z.string().trim().min(1).max(40).transform((s) => s.replace(/\s+/g, " "));

/** Saves a tag someone typed, so it can be tapped next time. Already there = fine. */
async function addTagOptionImpl(input: { grp: string; name: string }): Promise<ActionResult<TagOption>> {
  const tr = await getTr();
  const parsed = z.object({ grp: tagText, name: tagText }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("tags.invalid") };
  const profile = await getCurrentProfile();
  if (!profile) return { ok: false, error: tr("errors.NOT_AUTHENTICATED") };
  const supabase = await createClient();
  const row = { business_id: profile.business_id, created_by: profile.id, ...parsed.data };
  const { data, error } = await supabase.from("tag_options").insert(row).select("id, grp, name").single();
  if (error?.code === "23505") {
    const { data: existing } = await supabase.from("tag_options").select("id, grp, name")
      .ilike("grp", parsed.data.grp.replace(/[%_\\]/g, "\\$&")).ilike("name", parsed.data.name.replace(/[%_\\]/g, "\\$&")).maybeSingle();
    if (existing) return { ok: true, data: existing };
  }
  if (error) return { ok: false, error: missing(error.code) ? tr("tags.needsUpdate") : friendlyError(error, tr) };
  return { ok: true, data: data! };
}

/** Owner only (checked in the database too). */
async function removeTagOptionImpl(id: string): Promise<ActionResult> {
  const tr = await getTr();
  if (!uuid.safeParse(id).success) return { ok: false, error: tr("tags.invalid") };
  const profile = await getCurrentProfile();
  if (profile?.role !== "owner") return { ok: false, error: tr("errors.OWNER_ONLY") };
  const supabase = await createClient();
  const { error } = await supabase.from("tag_options").delete().eq("id", id);
  if (error) return { ok: false, error: friendlyError(error, tr) };
  return { ok: true };
}

/**
 * What a store sells (owner only): decides that store's screens. New stores
 * copy the first store's type, so the business default only follows that
 * store. Without a store (or before migration 28) only the default changes.
 */
async function setStoreTypeImpl(type: StoreType, storeId?: string): Promise<ActionResult> {
  const tr = await getTr();
  if (!STORE_TYPES.includes(type)) return { ok: false, error: tr("tags.invalid") };
  if (storeId !== undefined && !/^[0-9a-f-]{36}$/i.test(storeId)) return { ok: false, error: tr("errors.invalidStore") };
  const profile = await getCurrentProfile();
  if (profile?.role !== "owner") return { ok: false, error: tr("errors.OWNER_ONLY") };
  const supabase = await createClient();
  if (storeId) {
    const { data, error } = await supabase.from("stores").update({ store_type: type }).eq("id", storeId).select("id");
    if (error) return { ok: false, error: missing(error.code) ? tr("tags.needsUpdate") : friendlyError(error, tr) };
    if (!data?.length) return { ok: false, error: tr("errors.invalidStore") };
    const { data: first } = await supabase.from("stores").select("id").order("created_at").limit(1).maybeSingle();
    if (first && first.id !== storeId) { revalidatePath("/", "layout"); return { ok: true, message: tr("storeType.saved") }; }
  }
  const { error } = await supabase.from("businesses").update({ store_type: type }).eq("id", profile.business_id);
  if (error) return { ok: false, error: missing(error.code) ? tr("tags.needsUpdate") : friendlyError(error, tr) };
  revalidatePath("/", "layout");
  return { ok: true, message: tr("storeType.saved") };
}

export const getTagOptions = logged("getTagOptions", getTagOptionsImpl);
export const addTagOption = logged("addTagOption", addTagOptionImpl);
export const removeTagOption = logged("removeTagOption", removeTagOptionImpl);
export const setStoreType = logged("setStoreType", setStoreTypeImpl);
