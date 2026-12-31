"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ownerProfile, requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { adminKeyMissingMessage, createAdminClient } from "@/lib/supabase/admin";
import { getTr } from "@/i18n/server";
import { logged } from "@/lib/error-log";
import { uuid } from "@/lib/validation";
import type { ActionResult } from "@/lib/types";
import { issueReceipt, loadReceiptSettings } from "@/lib/receipts/issue";
import { morningToken } from "@/lib/receipts/morning";
import { toReceiptInfo, type ReceiptInfo, type ReceiptSettingsView } from "@/lib/receipts/types";

const text = (max: number) => z.string().trim().max(max).optional().transform((v) => v || undefined);

const settingsSchema = z.object({
  provider: z.enum(["none", "builtin", "morning"]),
  auto_issue: z.boolean(),
  doc_type: z.union([z.literal(320), z.literal(400)]),
  lang: z.enum(["he", "en"]),
  morning_sandbox: z.boolean(),
  morning_key_id: z.string().trim().max(200),
  /** Empty = keep the saved secret. */
  morning_secret: z.string().trim().max(400),
  details: z.object({
    legal_name: text(200), tax_id: text(40), address: text(300), phone: text(40), footer: text(500),
  }),
});

async function getReceiptSettingsImpl(): Promise<ActionResult<ReceiptSettingsView>> {
  const tr = await getTr();
  const owner = await ownerProfile();
  if (!owner) return { ok: false, error: tr("errors.OWNER_ONLY") };
  const admin = await createAdminClient();
  if (!admin) return { ok: false, error: await adminKeyMissingMessage() };
  const s = await loadReceiptSettings(admin, owner.business_id);
  return {
    ok: true,
    data: {
      provider: s?.provider ?? "none",
      auto_issue: s?.auto_issue ?? true,
      doc_type: (s?.doc_type === 400 ? 400 : 320),
      lang: s?.lang ?? "he",
      morning_sandbox: s?.morning_sandbox ?? false,
      morning_key_id: s?.morning_key_id ?? "",
      has_secret: !!s?.morning_secret,
      details: s?.details ?? {},
    },
  };
}

async function saveReceiptSettingsImpl(input: unknown): Promise<ActionResult> {
  const tr = await getTr();
  const owner = await ownerProfile();
  if (!owner) return { ok: false, error: tr("errors.OWNER_ONLY") };
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("receipts.invalidSettings") };
  const v = parsed.data;
  const admin = await createAdminClient();
  if (!admin) return { ok: false, error: await adminKeyMissingMessage() };
  const prev = await loadReceiptSettings(admin, owner.business_id);
  const secret = v.morning_secret || prev?.morning_secret || null;
  if (v.provider === "morning" && (!v.morning_key_id || !secret)) return { ok: false, error: tr("receipts.keyRequired") };

  const { error } = await admin.from("receipt_settings").upsert({
    business_id: owner.business_id,
    provider: v.provider,
    auto_issue: v.auto_issue,
    doc_type: v.doc_type,
    lang: v.lang,
    morning_sandbox: v.morning_sandbox,
    morning_key_id: v.morning_key_id || null,
    morning_secret: secret,
    details: v.details,
    updated_at: new Date().toISOString(),
  }, { onConflict: "business_id" });
  if (error) return { ok: false, error: error.code === "42P01" ? tr("receipts.needsUpdate") : tr("errors.generic") };
  revalidatePath("/settings/receipts");
  return { ok: true, message: tr("receipts.saved") };
}

/** Checks the Morning key without issuing anything. */
async function testMorningImpl(input: { keyId: string; secret: string; sandbox: boolean }): Promise<ActionResult> {
  const tr = await getTr();
  const owner = await ownerProfile();
  if (!owner) return { ok: false, error: tr("errors.OWNER_ONLY") };
  const parsed = z.object({ keyId: z.string().trim().min(1).max(200), secret: z.string().trim().max(400), sandbox: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("receipts.keyRequired") };
  let secret = parsed.data.secret;
  if (!secret) {
    const admin = await createAdminClient();
    secret = (admin && (await loadReceiptSettings(admin, owner.business_id))?.morning_secret) || "";
  }
  if (!secret) return { ok: false, error: tr("receipts.keyRequired") };
  try {
    await morningToken({ keyId: parsed.data.keyId, secret, sandbox: parsed.data.sandbox });
    return { ok: true, message: tr("receipts.testOk") };
  } catch (e) {
    console.error("testMorning failed", e);
    return { ok: false, error: tr("receipts.testFailed") };
  }
}

/**
 * Issues (or re-sends) the receipt for a sale or cart. Anyone who can see the
 * sale may do it; an optional customer email/phone is put on the receipt.
 */
async function issueReceiptForImpl(input: {
  saleRef: string; customer?: { name?: string; email?: string; phone?: string } | null; retry?: boolean;
}): Promise<ActionResult<ReceiptInfo>> {
  const tr = await getTr();
  const profile = await requireProfile();
  const parsed = z.object({
    saleRef: uuid,
    customer: z.object({ name: text(120), email: z.string().trim().email().max(200).optional().or(z.literal("").transform(() => undefined)), phone: text(30) })
      .nullable().optional(),
    retry: z.boolean().optional(),
  }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("receipts.badCustomer") };
  const { saleRef, retry } = parsed.data;
  const customer = parsed.data.customer && Object.values(parsed.data.customer).some(Boolean) ? parsed.data.customer : null;

  // Access check through RLS: the caller must be able to see the sale.
  const supabase = await createClient();
  const { data: visible } = await supabase.from("sales").select("id").or(`id.eq.${saleRef},cart_id.eq.${saleRef}`).limit(1);
  if (!visible?.length) return { ok: false, error: tr("errors.NOT_FOUND") };

  const admin = await createAdminClient();
  if (!admin) return { ok: false, error: await adminKeyMissingMessage() };
  const settings = await loadReceiptSettings(admin, profile.business_id);
  if (!settings || settings.provider === "none") return { ok: false, error: tr("receipts.notSetUp") };
  const row = await issueReceipt(admin, profile.business_id, saleRef, { userId: profile.id, customer, retry: retry ?? true });
  if (!row) return { ok: false, error: tr("errors.generic") };
  revalidatePath("/sales");
  if (row.status === "failed") { console.error("receipt issue failed", row.error); return { ok: false, error: tr("receipts.failed") }; }
  return { ok: true, data: toReceiptInfo(row) };
}

/** Is receipt issuing set up (any member may ask; no details leak). */
async function receiptsEnabledImpl(): Promise<ActionResult<{ enabled: boolean; auto: boolean }>> {
  const profile = await requireProfile();
  const admin = await createAdminClient();
  if (!admin) return { ok: true, data: { enabled: false, auto: false } };
  const s = await loadReceiptSettings(admin, profile.business_id);
  return { ok: true, data: { enabled: !!s && s.provider !== "none", auto: !!s?.auto_issue } };
}

export const getReceiptSettings = logged("getReceiptSettings", getReceiptSettingsImpl);
export const saveReceiptSettings = logged("saveReceiptSettings", saveReceiptSettingsImpl, { logInput: false });
export const testMorning = logged("testMorning", testMorningImpl, { logInput: false });
export const issueReceiptFor = logged("issueReceiptFor", issueReceiptForImpl, { logInput: false });
export const receiptsEnabled = logged("receiptsEnabled", receiptsEnabledImpl);
