import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { morningCreateDocument, otherPaymentType, type MorningPayment } from "./morning";
import type { ReceiptRow, ReceiptSettingsRow } from "./types";

/** Settings row (with the secret) — server only, service role only. */
export async function loadReceiptSettings(admin: SupabaseClient, businessId: string): Promise<ReceiptSettingsRow | null> {
  const { data, error } = await admin.from("receipt_settings").select("*").eq("business_id", businessId).maybeSingle();
  if (error) return null;
  return (data as ReceiptSettingsRow | null) ?? null;
}

interface SaleRow {
  id: string; store_id: string; item_name: string; size: string | null; color: string | null;
  quantity: number; unit_price_cents: number; total_cents: number; payment_method: string;
  cash_cents: number; credit_cents: number; other_cents: number; payment_other: string | null;
  voided_at: string | null; cart_id: string | null;
}

export interface IssueOptions {
  userId?: string | null;
  customer?: { name?: string; email?: string; phone?: string } | null;
  /** Issue again after a failure. */
  retry?: boolean;
}

/**
 * Issues the receipt for a sale (sale id) or a cart (cart id). Idempotent: an
 * issued receipt is returned as is. Never throws: failures are stored on the
 * receipt row so they can be retried from the Sales page.
 */
export async function issueReceipt(
  admin: SupabaseClient, businessId: string, saleRef: string, opts: IssueOptions = {},
): Promise<ReceiptRow | null> {
  const settings = await loadReceiptSettings(admin, businessId);
  if (!settings || settings.provider === "none") return null;

  const { data: existing } = await admin.from("receipts").select("*")
    .eq("business_id", businessId).eq("sale_ref", saleRef).maybeSingle();
  const prev = existing as ReceiptRow | null;
  if (prev && (prev.status === "issued" || (prev.status === "pending" && Date.now() - Date.parse(prev.updated_at) < 60_000))) return prev;
  if (prev && prev.status === "failed" && !opts.retry && !opts.customer) return prev;

  const { data: rows } = await admin.from("sales").select("*")
    .eq("business_id", businessId).or(`id.eq.${saleRef},cart_id.eq.${saleRef}`).is("voided_at", null);
  const sales = (rows ?? []) as SaleRow[];
  if (!sales.length) return prev;

  const total = sales.reduce((n, s) => n + s.total_cents, 0);
  const customer = opts.customer ?? prev?.customer ?? null;
  const base = {
    business_id: businessId, store_id: sales[0].store_id, sale_ref: saleRef, provider: settings.provider,
    status: "pending", error: null, total_cents: total, customer, issued_by: opts.userId ?? prev?.issued_by ?? null,
    updated_at: new Date().toISOString(),
  };
  const { data: claimed, error: claimErr } = await admin.from("receipts")
    .upsert(base, { onConflict: "business_id,sale_ref" }).select("*").single();
  if (claimErr || !claimed) return prev;
  const row = claimed as ReceiptRow;

  const finish = async (patch: Partial<ReceiptRow>) => {
    const { data } = await admin.from("receipts").update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", row.id).select("*").single();
    return (data as ReceiptRow | null) ?? { ...row, ...patch };
  };

  try {
    if (settings.provider === "builtin") {
      if (row.number) return finish({ status: "issued", url: `/r/${row.public_token}` });
      const { data: n, error } = await admin.rpc("take_receipt_number", { p_business_id: businessId });
      if (error) throw new Error(error.message);
      return finish({ status: "issued", number: String(n), url: `/r/${row.public_token}` });
    }

    if (!settings.morning_key_id || !settings.morning_secret) throw new Error("Morning API key is missing");
    const label = (s: SaleRow) => [s.item_name, [s.size, s.color].filter(Boolean).join(" / ")].filter(Boolean).join(" · ");
    const sum = (k: "cash_cents" | "credit_cents" | "other_cents") => sales.reduce((n, s) => n + (s[k] ?? 0), 0);
    const payments: MorningPayment[] = [];
    if (sum("cash_cents")) payments.push({ type: 1, amountCents: sum("cash_cents") });
    if (sum("credit_cents")) payments.push({ type: 3, amountCents: sum("credit_cents") });
    if (sum("other_cents")) payments.push({ ...otherPaymentType(sales.find((s) => s.payment_other)?.payment_other), amountCents: sum("other_cents") });

    const doc = await morningCreateDocument(
      { keyId: settings.morning_key_id, secret: settings.morning_secret, sandbox: settings.morning_sandbox },
      {
        docType: settings.doc_type as 320 | 400,
        lang: settings.lang,
        lines: sales.map((s) => ({ description: label(s), quantity: s.quantity, priceCents: s.unit_price_cents })),
        payments,
        client: customer ?? undefined,
      },
    );
    return finish({ status: "issued", number: doc.number, url: doc.url, external_id: doc.id, error: null });
  } catch (e) {
    return finish({ status: "failed", error: (e instanceof Error ? e.message : String(e)).slice(0, 500) });
  }
}

/** After a sale: issue automatically when the business has it switched on. */
export async function autoIssueReceipt(admin: SupabaseClient | null, businessId: string, saleRef: string, userId?: string | null) {
  if (!admin) return null;
  try {
    const settings = await loadReceiptSettings(admin, businessId);
    if (!settings || settings.provider === "none" || !settings.auto_issue) return null;
    return await issueReceipt(admin, businessId, saleRef, { userId });
  } catch {
    return null;
  }
}
