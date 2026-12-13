"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/auth";
import { friendlyError } from "@/lib/errors";
import type { ActionResult } from "@/lib/types";
import { getTr } from "@/i18n/server";
import { logged } from "@/lib/error-log";
import { STORAGE_IMAGE_PATH, uuid } from "@/lib/validation";
import { newRackPhotoSchema, rackSpotsSchema, type RackSpot } from "@/lib/rack-photos";

// Before migration 29 the table doesn't exist yet.
const missing = (code?: string) => ["PGRST202", "PGRST204", "PGRST205", "42P01", "42703"].includes(code ?? "");

/** Saves a rack photo (the boxes come after, one item at a time). */
async function createRackPhotoImpl(input: unknown): Promise<ActionResult<{ id: string }>> {
  const tr = await getTr();
  const parsed = newRackPhotoSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("errors.invalidInput") };
  if (!STORAGE_IMAGE_PATH.test(parsed.data.image_path)) return { ok: false, error: tr("errors.invalidPhoto") };
  if (parsed.data.back_image_path && !STORAGE_IMAGE_PATH.test(parsed.data.back_image_path)) return { ok: false, error: tr("errors.invalidPhoto") };
  if (!(await getCurrentProfile())) return { ok: false, error: tr("errors.NOT_AUTHENTICATED") };
  const supabase = await createClient();
  const { data, error } = await supabase.from("rack_photos").insert(parsed.data).select("id").single();
  if (error) return { ok: false, error: missing(error.code) ? tr("racks.needsUpdate") : friendlyError(error, tr) };
  revalidatePath("/inventory/racks");
  return { ok: true, data: { id: data.id } };
}

/** Replaces the boxes on a rack photo. Every box must point at an item in the same store. */
async function saveRackSpotsImpl(input: { id: string; spots: RackSpot[] }): Promise<ActionResult> {
  const tr = await getTr();
  const id = uuid.safeParse(input.id);
  const spots = rackSpotsSchema.safeParse(input.spots);
  if (!id.success || !spots.success) return { ok: false, error: tr("errors.invalidInput") };
  const supabase = await createClient();
  const { data: photo } = await supabase.from("rack_photos").select("store_id").eq("id", id.data).maybeSingle();
  if (!photo) return { ok: false, error: tr("errors.invalidRequest") };
  const ids = [...new Set(spots.data.map((s) => s.item_id))];
  if (ids.length) {
    const { data: items } = await supabase.from("items").select("id").in("id", ids).eq("store_id", photo.store_id);
    if ((items ?? []).length !== ids.length) return { ok: false, error: tr("errors.ITEM_NOT_FOUND") };
  }
  const { error } = await supabase.from("rack_photos")
    .update({ spots: spots.data, updated_at: new Date().toISOString() }).eq("id", id.data);
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidatePath("/inventory/racks");
  return { ok: true };
}

/** Removes a rack photo (the items on it stay). */
async function deleteRackPhotoImpl(id: string): Promise<ActionResult> {
  const tr = await getTr();
  if (!uuid.safeParse(id).success) return { ok: false, error: tr("errors.invalidInput") };
  const supabase = await createClient();
  const { data, error } = await supabase.from("rack_photos").delete().eq("id", id).select("id");
  if (error) return { ok: false, error: friendlyError(error, tr) };
  if (!data?.length) return { ok: false, error: tr("errors.OWNER_ONLY") };
  revalidatePath("/inventory/racks");
  return { ok: true, message: tr("racks.deleted") };
}

export const createRackPhoto = logged("createRackPhoto", createRackPhotoImpl);
export const saveRackSpots = logged("saveRackSpots", saveRackSpotsImpl);
export const deleteRackPhoto = logged("deleteRackPhoto", deleteRackPhotoImpl);
