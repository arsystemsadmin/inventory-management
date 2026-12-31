"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { ownerProfile } from "@/lib/auth";
import { friendlyError } from "@/lib/errors";
import type { ActionResult } from "@/lib/types";
import { getLang, getTr } from "@/i18n/server";
import { clashMessage, findEditClash, normIdentity, type ClashRow, type EditTarget } from "@/lib/rename-clash";
import { fetchAllPages, ilikeExact } from "@/lib/catalog";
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
  if (!(await ownerProfile())) return { ok: false, error: tr("errors.OWNER_ONLY") };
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
  if (!(await ownerProfile())) return { ok: false, error: tr("errors.OWNER_ONLY") };
  const parsed = z.object({ id: z.string().uuid(), note: z.string().max(500).optional() }).safeParse({ id: requestId, note });
  if (!parsed.success) return { ok: false, error: tr("errors.invalidRequest") };
  const supabase = await createClient();

  // For an item edit, pre-flight the rename/size/color across every
  // affected store before deciding: a clash leaves the request pending
  // with a plain explanation, instead of splitting the product (BIN-09).
  // The same row set is used after approval to sync catalog copies when
  // the database predates migration 37 (do_edit_item now propagates).
  let syncGroups: { ids: string[]; fields: Record<string, unknown> }[] = [];
  if (approve) {
    const { data: req } = await supabase.from("approval_requests")
      .select("kind, item_id, changes, status").eq("id", parsed.data.id).maybeSingle();
    if (req?.kind === "edit_item" && req.item_id && req.status === "pending") {
      const changes = (req.changes ?? {}) as Record<string, unknown>;
      const { data: itemRow } = await supabase.from("items")
        .select("id, store_id, name, size, color, archived, catalog_id").eq("id", req.item_id).maybeSingle();
      const item = itemRow as ClashRow | null;
      if (item) {
        const wholeProduct = !!(changes._rename_product || changes._product_wide);
        let siblings: ClashRow[] = [item];
        if (wholeProduct && typeof changes.name === "string") {
          // Targeted by product name, paginated slim (BIN-02/13): a
          // whole-store scan truncates past 1,000 rows.
          const { rows } = await fetchAllPages<ClashRow>((from, to) => supabase.from("items")
            .select("id, store_id, name, size, color, archived, catalog_id")
            .eq("store_id", item.store_id).eq("archived", false)
            .ilike("name", ilikeExact(item.name))
            .order("name").order("id").range(from, to) as never);
          siblings = rows.filter((r) => normIdentity(r.name) === normIdentity(item.name));
          if (!siblings.some((r) => r.id === item.id)) siblings.push(item);
        }
        const catalogIds = [...new Set(siblings.map((r) => r.catalog_id).filter(Boolean))] as string[];
        let copies: ClashRow[] = [];
        if (catalogIds.length) {
          const { rows } = await fetchAllPages<ClashRow>((from, to) => supabase.from("items")
            .select("id, store_id, name, size, color, archived, catalog_id")
            .in("catalog_id", catalogIds).eq("archived", false)
            .order("name").order("id").range(from, to) as never);
          const own = new Set(siblings.map((r) => r.id));
          copies = rows.filter((r) => !own.has(r.id));
        }
        const nameRows = [...siblings, ...copies];
        if ("name" in changes || "size" in changes || "color" in changes) {
          const newName = typeof changes.name === "string" ? changes.name : item.name;
          const rows = "name" in changes ? nameRows : [item];
          const targets: EditTarget[] = rows.map((r) => r.id === item.id
            ? {
                id: r.id, store_id: r.store_id, currentName: r.name, name: newName,
                size: "size" in changes ? changes.size as string | null : r.size ?? null,
                color: "color" in changes ? changes.color as string | null : r.color ?? null,
                changed: normIdentity(newName) !== normIdentity(r.name)
                  || ("size" in changes && normIdentity(changes.size as string | null) !== normIdentity(r.size))
                  || ("color" in changes && normIdentity(changes.color as string | null) !== normIdentity(r.color)),
              }
            : {
                id: r.id, store_id: r.store_id, currentName: r.name, name: newName,
                size: r.size ?? null, color: r.color ?? null,
                changed: normIdentity(newName) !== normIdentity(r.name),
              });
          const storeIds = [...new Set(targets.map((t) => t.store_id))];
          // Clash rows are only those carrying the target name (BIN-13).
          const { rows: allRows, error: allError } = await fetchAllPages<ClashRow>((from, to) =>
            supabase.from("items")
              .select("id, store_id, name, size, color, archived")
              .in("store_id", storeIds).eq("archived", false)
              .ilike("name", ilikeExact(newName))
              .order("name").order("id").range(from, to) as never);
          if (allError) return { ok: false, error: friendlyError(allError as never, tr) };
          const clash = findEditClash(allRows, targets);
          if (clash) {
            const { data: store } = await supabase.from("stores")
              .select("name").eq("id", clash.storeId).maybeSingle();
            return { ok: false, error: clashMessage(tr, clash, store?.name ?? null, await getLang()) };
          }
        }
        // Shared fields sync to catalog copies; product-wide edits also
        // sync to siblings, whole-product renames sync the name to both.
        const SHARED = ["name", "category", "price_cents", "cost_cents", "brand", "tags"];
        const shared = Object.fromEntries(Object.entries(changes).filter(([k]) => SHARED.includes(k)));
        if (Object.keys(shared).length) {
          if (changes._product_wide) {
            syncGroups = [{ ids: nameRows.filter((r) => r.id !== item.id).map((r) => r.id), fields: shared }];
          } else if (changes._rename_product) {
            syncGroups = [
              { ids: nameRows.filter((r) => r.id !== item.id).map((r) => r.id), fields: { name: shared.name } },
              { ids: copies.filter((r) => r.catalog_id && r.catalog_id === item.catalog_id).map((r) => r.id), fields: shared },
            ];
          } else {
            syncGroups = [{ ids: copies.map((r) => r.id), fields: shared }];
          }
          syncGroups = syncGroups.filter((g) => g.ids.length && Object.keys(g.fields).length);
        }
      }
    }
  }

  const { error } = await supabase.rpc("decide_approval", {
    p_request_id: parsed.data.id, p_approve: approve, p_note: parsed.data.note ?? null,
  });
  // The stock changed since the request (e.g. it sold): explain instead of "out of stock".
  if (error?.message?.includes("OUT_OF_STOCK")) return { ok: false, error: tr("errors.approvalStockChanged") };
  if (error) return { ok: false, error: friendlyError(error, tr) };

  // Belt and braces for databases before migration 37: do_edit_item there
  // updates one row only, so sync the copies here and surface any failure
  // instead of reporting success on a desync (BIN-08/09). After the
  // migration this rewrites the same values.
  if (approve) {
    for (const g of syncGroups) {
      const { data, error: syncError } = await supabase.from("items").update(g.fields)
        .in("id", g.ids).select("id");
      if (syncError || (data ?? []).length !== g.ids.length) {
        revalidateSales();
        return { ok: false, error: tr("errors.partialSave") };
      }
    }
  }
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
  const loadItems = (columns: string) => fetchAllPages<StoreItemOption>((from, to) => supabase.from("items")
    .select(columns)
    .eq("store_id", storeId).eq("archived", false)
    .order("name").order("id").range(from, to) as never);
  const first = await loadItems("id, name, alt_name, size, color, price_cents, quantity, sku");
  const items = first.error
    ? (await loadItems("id, name, size, color, price_cents, quantity, sku")).rows
    : first.rows;
  return {
    ok: true,
    data: {
      saleRef, storeId,
      lines: lines.map((l) => ({ ...l, refunded_qty: l.refunded_qty ?? 0 })) as SaleLine[],
      items,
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
