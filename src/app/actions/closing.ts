"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { friendlyError } from "@/lib/errors";
import { getTr } from "@/i18n/server";
import { logged } from "@/lib/error-log";
import { uuid } from "@/lib/validation";
import type { ActionResult } from "@/lib/types";
import type { DaySummary, StoreClosing } from "@/lib/closing";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function getDaySummaryImpl(input: { storeId: string; day: string }): Promise<ActionResult<DaySummary>> {
  const tr = await getTr();
  await requireProfile();
  const parsed = z.object({ storeId: uuid, day }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("errors.generic") };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("store_day_summary", { p_store_id: parsed.data.storeId, p_day: parsed.data.day });
  if (error) return { ok: false, error: error.code === "PGRST202" ? tr("closing.needsUpdate") : friendlyError(error, tr) };
  const summary = data as DaySummary;
  // The day's opening float: the first one counted at clock-in that day
  // (later shifts recounting the same register do not replace it).
  // Degrades to null until migration 36 runs.
  try {
    const { data: tz } = await supabase.rpc("business_timezone");
    const zone = (tz as string) || "Asia/Jerusalem";
    const nextDay = new Date(`${parsed.data.day}T12:00:00Z`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    const { data: floats } = await supabase.from("time_entries")
      .select("opening_float_cents, clock_in")
      .eq("store_id", parsed.data.storeId)
      .not("opening_float_cents", "is", null)
      .gte("clock_in", `${parsed.data.day} 00:00:00 ${zone}`)
      .lt("clock_in", `${nextDay.toISOString().slice(0, 10)} 00:00:00 ${zone}`)
      .order("clock_in", { ascending: true })
      .limit(1);
    summary.opening_float_cents = floats?.[0]?.opening_float_cents ?? null;
  } catch { summary.opening_float_cents = null; }
  return { ok: true, data: summary };
}

async function closeDayImpl(input: {
  storeId: string; day: string; openingCents: number; countedCents: number; notes?: string;
}): Promise<ActionResult<StoreClosing>> {
  const tr = await getTr();
  await requireProfile();
  const parsed = z.object({
    storeId: uuid, day,
    openingCents: z.number().int().min(0).max(100_000_000),
    countedCents: z.number().int().min(0).max(100_000_000),
    notes: z.string().max(1000, "validation.fieldTooLong").optional(),
  }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("errors.INVALID_AMOUNT") };
  const v = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("close_store_day", {
    p_store_id: v.storeId, p_day: v.day, p_opening_cents: v.openingCents, p_counted_cents: v.countedCents, p_notes: v.notes ?? null,
  });
  if (error) return { ok: false, error: error.code === "PGRST202" ? tr("closing.needsUpdate") : friendlyError(error, tr) };
  revalidatePath("/closing");
  return { ok: true, data: data as StoreClosing, message: tr("closing.saved") };
}

export const getDaySummary = logged("getDaySummary", getDaySummaryImpl);
export const closeDay = logged("closeDay", closeDayImpl);
