"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireOwner } from "@/lib/auth";
import { friendlyError } from "@/lib/errors";
import type { ActionResult } from "@/lib/types";
import { getTr } from "@/i18n/server";
import { logged } from "@/lib/error-log";
import { uuid } from "@/lib/validation";
import type { ExchangeResult, RefundResult, SaleChangeData, SaleLine, StoreItemOption } from "@/lib/sale-change";

function revalidateSales() {
  revalidatePath("/sales");
  revalidatePath("/dashboard");
  revalidatePath("/inventory");
  revalidatePath("/stores", "layout");
  revalidatePath("/approvals");
}

/** Add, replace (path) or remove (null) a sale's proof-of-payment photo. Optional, any time. */
async function setSaleProofImpl(input: { saleId: string; proofPath: string | null }): Promise<ActionResult> {
  const tr = await getTr();
  const parsed = z.object({ saleId: z.string().uuid(), proofPath: z.string().max(300).nullable() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("errors.invalidSale") };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_sale_proof", { p_sale_id: parsed.data.saleId, p_proof_path: parsed.data.proofPath });
  if (error?.code === "PGRST202") return { ok: false, error: tr("errors.paymentNeedsUpdate") };
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidateSales();
  return { ok: true, message: parsed.data.proofPath ? tr("proof.saved") : tr("proof.removed") };
}

async function voidSaleImpl(saleId: string): Promise<ActionResult> {
  const tr = await getTr();
  await requireOwner();
  if (!z.string().uuid().safeParse(saleId).success) return { ok: false, error: tr("errors.invalidSale") };
  const supabase = await createClient();
  const { error } = await supabase.rpc("void_sale", { p_sale_id: saleId });
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidateSales();
  return { ok: true, message: tr("toasts.saleVoided") };
}

async function requestVoidImpl(saleId: string, reason?: string): Promise<ActionResult> {
  const tr = await getTr();
  const parsed = z.object({ saleId: z.string().uuid(), reason: z.string().max(500).optional() }).safeParse({ saleId, reason });
  if (!parsed.success) return { ok: false, error: tr("errors.invalidSale") };
  const supabase = await createClient();
  const { error } = await supabase.rpc("request_approval", {
    p_kind: "void_sale", p_target_id: parsed.data.saleId, p_reason: parsed.data.reason ?? null,
  });
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidatePath("/approvals");
  return { ok: true, message: tr("toasts.voidRequested") };
}

async function decideApprovalImpl(requestId: string, approve: boolean, note?: string): Promise<ActionResult> {
  const tr = await getTr();
  await requireOwner();
  const parsed = z.object({ id: z.string().uuid(), note: z.string().max(500).optional() }).safeParse({ id: requestId, note });
  if (!parsed.success) return { ok: false, error: tr("errors.invalidRequest") };
  const supabase = await createClient();
  const { error } = await supabase.rpc("decide_approval", {
    p_request_id: parsed.data.id, p_approve: approve, p_note: parsed.data.note ?? null,
  });
  // The stock changed since the request (e.g. it sold): explain instead of "out of stock".
  if (error?.message?.includes("OUT_OF_STOCK")) return { ok: false, error: tr("errors.approvalStockChanged") };
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidateSales();
  return { ok: true, message: approve ? tr("toasts.approved") : tr("toasts.rejected") };
}

// ---------------------------------------------------------------------------
// Change the items on a finished sale, and refunds (migration 25)
// ---------------------------------------------------------------------------
const method = z.enum(["cash", "credit", "other"]);
const exchangeInput = z.object({
  saleRef: uuid,
  lines: z.array(z.object({ itemId: uuid, quantity: z.number().int().min(1).max(1000) })).min(1).max(50),
  method,
  otherName: z.string().trim().max(60).optional(),
  reason: z.string().max(500).optional(),
});
type ExchangeInput = z.infer<typeof exchangeInput>;
const needsUpdate = (code: string | undefined, tr: (k: "saleChange.needsUpdate") => string) =>
  code === "PGRST202" || code === "42883" ? tr("saleChange.needsUpdate") : null;

/** The sale's current lines and what the store has to swap in. */
async function getSaleChangeDataImpl(saleRef: string): Promise<ActionResult<SaleChangeData>> {
  const tr = await getTr();
  if (!uuid.safeParse(saleRef).success) return { ok: false, error: tr("errors.invalidSale") };
  const supabase = await createClient();
  const { data: lines, error } = await supabase.from("sales").select("*")
    .or(`id.eq.${saleRef},cart_id.eq.${saleRef}`).is("voided_at", null).order("created_at");
  if (error) return { ok: false, error: friendlyError(error, tr) };
  if (!lines?.length) return { ok: false, error: tr("errors.SALE_NOT_FOUND") };
  const storeId = lines[0].store_id as string;
  const { data: items } = await supabase.from("items")
    .select("id, name, size, color, price_cents, quantity, sku")
    .eq("store_id", storeId).eq("archived", false).order("name").limit(2000);
  return {
    ok: true,
    data: {
      saleRef, storeId,
      lines: lines.map((l) => ({ ...l, refunded_qty: l.refunded_qty ?? 0 })) as SaleLine[],
      items: (items ?? []) as StoreItemOption[],
    },
  };
}

/** Swap the items. Same or higher total: anyone. Lower: owners (employees use requestSaleExchange). */
async function exchangeSaleImpl(input: ExchangeInput): Promise<ActionResult<ExchangeResult>> {
  const tr = await getTr();
  const parsed = exchangeInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("errors.INVALID_QUANTITY") };
  const v = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("exchange_sale", {
    p_sale_ref: v.saleRef,
    p_lines: v.lines.map((l) => ({ item_id: l.itemId, quantity: l.quantity })),
    p_payment_method: v.method,
    p_payment_other: v.otherName || null,
  });
  if (error) return { ok: false, error: needsUpdate(error.code, tr) ?? friendlyError(error, tr) };
  revalidateSales();
  return { ok: true, data: data as ExchangeResult, message: tr("saleChange.saved") };
}

async function requestSaleExchangeImpl(input: ExchangeInput): Promise<ActionResult> {
  const tr = await getTr();
  const parsed = exchangeInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("errors.INVALID_QUANTITY") };
  const v = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("request_sale_exchange", {
    p_sale_ref: v.saleRef,
    p_lines: v.lines.map((l) => ({ item_id: l.itemId, quantity: l.quantity })),
    p_payment_method: v.method,
    p_payment_other: v.otherName || null,
    p_reason: v.reason || null,
  });
  if (error) return { ok: false, error: needsUpdate(error.code, tr) ?? friendlyError(error, tr) };
  revalidatePath("/approvals");
  revalidatePath("/sales");
  return { ok: true, message: tr("saleChange.requested") };
}

/** Return units of a sale: stock goes back, the money is logged as a refund. Anyone. */
async function refundSaleImpl(input: {
  saleRef: string; lines: { saleId: string; quantity: number }[]; method: "cash" | "credit" | "other";
  otherName?: string; reason?: string;
}): Promise<ActionResult<RefundResult>> {
  const tr = await getTr();
  const parsed = z.object({
    saleRef: uuid,
    lines: z.array(z.object({ saleId: uuid, quantity: z.number().int().min(1).max(1000) })).min(1).max(50),
    method,
    otherName: z.string().trim().max(60).optional(),
    reason: z.string().max(500).optional(),
  }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("errors.INVALID_QUANTITY") };
  const v = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("refund_sale", {
    p_sale_ref: v.saleRef,
    p_lines: v.lines.map((l) => ({ sale_id: l.saleId, quantity: l.quantity })),
    p_method: v.method,
    p_payment_other: v.otherName || null,
    p_reason: v.reason || null,
  });
  if (error) return { ok: false, error: needsUpdate(error.code, tr) ?? friendlyError(error, tr) };
  revalidateSales();
  return { ok: true, data: data as RefundResult, message: tr("saleChange.refunded") };
}

// Failures are recorded in the developer error log (see src/lib/error-log.ts).
export const setSaleProof = logged("setSaleProof", setSaleProofImpl);
export const voidSale = logged("voidSale", voidSaleImpl);
export const requestVoid = logged("requestVoid", requestVoidImpl);
export const decideApproval = logged("decideApproval", decideApprovalImpl);
export const getSaleChangeData = logged("getSaleChangeData", getSaleChangeDataImpl);
export const exchangeSale = logged("exchangeSale", exchangeSaleImpl);
export const requestSaleExchange = logged("requestSaleExchange", requestSaleExchangeImpl);
export const refundSale = logged("refundSale", refundSaleImpl);
