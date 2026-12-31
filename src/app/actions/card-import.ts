"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ownerProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { friendlyError } from "@/lib/errors";
import { getTr } from "@/i18n/server";
import { logged } from "@/lib/error-log";
import { uuid } from "@/lib/validation";
import type { ActionResult } from "@/lib/types";

export interface CardImportResult {
  imported: number; duplicates: number; matched: number; unmatched: number; skipped: number; card_sales_without_payment: number;
}

const row = z.object({
  occurred_at: z.string().datetime(),
  amount_cents: z.number().int().positive().max(100_000_000),
  card_last4: z.string().max(40, "validation.fieldTooLong").optional(),
  card_brand: z.string().max(40, "validation.fieldTooLong").optional(),
  external_id: z.string().max(120, "validation.fieldTooLong").optional(),
});

/** Owner uploads the card company's transaction report; each line is matched to a card sale. */
async function importCardReportImpl(input: { storeId: string; rows: unknown[]; windowMinutes?: number }): Promise<ActionResult<CardImportResult>> {
  const tr = await getTr();
  if (!(await ownerProfile())) return { ok: false, error: tr("errors.OWNER_ONLY") };
  const parsed = z.object({
    storeId: uuid,
    rows: z.array(row).min(1).max(5000),
    windowMinutes: z.number().int().min(1).max(240).optional(),
  }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("errors.INVALID_IMPORT") };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("import_card_transactions", {
    p_store_id: parsed.data.storeId, p_rows: parsed.data.rows, p_window_minutes: parsed.data.windowMinutes ?? 20,
  });
  if (error) return { ok: false, error: error.code === "PGRST202" ? tr("cardImport.needsUpdate") : friendlyError(error, tr) };
  revalidatePath("/sales");
  return { ok: true, data: data as CardImportResult };
}

export const importCardReport = logged("importCardReport", importCardReportImpl, { logInput: false });
