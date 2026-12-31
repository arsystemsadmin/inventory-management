"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { ownerProfile } from "@/lib/auth";
import { friendlyError, validationMessage } from "@/lib/errors";
import type { ActionResult } from "@/lib/types";

function revalidateTime() {
  revalidatePath("/clock");
  revalidatePath("/payroll");
  revalidatePath("/dashboard");
  revalidatePath("/employees");
}

async function clockInImpl(storeId: string): Promise<ActionResult> {
  const tr = await getTr();
  if (!z.string().uuid().safeParse(storeId).success) return { ok: false, error: tr("errors.pickStore") };
  const supabase = await createClient();
  const { error } = await supabase.rpc("clock_in", { p_store_id: storeId });
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidateTime();
  return { ok: true, message: tr("toasts.clockedIn") };
}

/**
 * Save the opening float (cash counted in the register) on the caller's
 * open shift. Optional and skippable in the UI; until migration 36 runs
 * this reports that plainly instead of failing the clock-in.
 */
async function setOpeningFloatImpl(cents: number): Promise<ActionResult> {
  const tr = await getTr();
  if (!z.number().int().min(0).max(100_000_000).safeParse(cents).success) {
    return { ok: false, error: tr("errors.INVALID_AMOUNT") };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_opening_float", { p_cents: cents });
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") return { ok: false, error: tr("clock.floatNeedsUpdate") };
    return { ok: false, error: friendlyError(error, tr) };
  }
  revalidateTime();
  revalidatePath("/closing");
  return { ok: true, message: tr("clock.floatSaved") };
}

async function clockOutImpl(): Promise<ActionResult> {
  const tr = await getTr();
  const supabase = await createClient();
  const { error } = await supabase.rpc("clock_out");
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidateTime();
  return { ok: true, message: tr("toasts.clockedOut") };
}

import { timeEntrySchema as entrySchema } from "@/lib/validation";
import { getTr } from "@/i18n/server";
import { logged } from "@/lib/error-log";

/** Owner adds or corrects a shift manually (RLS: owner-only writes). */
async function saveTimeEntryImpl(input: unknown): Promise<ActionResult> {
  const tr = await getTr();
  const owner = await ownerProfile();
  if (!owner) return { ok: false, error: tr("errors.OWNER_ONLY") };
  const parsed = entrySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: validationMessage(parsed.error, tr) };
  const { id, ...row } = parsed.data;
  const supabase = await createClient();
  const { error } = id
    ? await supabase.from("time_entries").update(row).eq("id", id)
    : await supabase.from("time_entries").insert({ ...row, business_id: owner.business_id });
  if (error) {
    if (error.code === "23505") return { ok: false, error: tr("errors.openShiftExists") };
    return { ok: false, error: friendlyError(error, tr) };
  }
  revalidateTime();
  return { ok: true, message: id ? tr("toasts.shiftUpdated") : tr("toasts.shiftAdded") };
}

async function deleteTimeEntryImpl(id: string): Promise<ActionResult> {
  const tr = await getTr();
  if (!(await ownerProfile())) return { ok: false, error: tr("errors.OWNER_ONLY") };
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: tr("errors.invalidShift") };
  const supabase = await createClient();
  const { error } = await supabase.from("time_entries").delete().eq("id", id);
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidateTime();
  return { ok: true, message: tr("toasts.shiftDeleted") };
}

// Failures are recorded in the developer error log (see src/lib/error-log.ts).
export const clockIn = logged("clockIn", clockInImpl);
export const setOpeningFloat = logged("setOpeningFloat", setOpeningFloatImpl);
export const clockOut = logged("clockOut", clockOutImpl);
export const saveTimeEntry = logged("saveTimeEntry", saveTimeEntryImpl);
export const deleteTimeEntry = logged("deleteTimeEntry", deleteTimeEntryImpl);
