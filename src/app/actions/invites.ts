"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ownerProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { adminKeyMissingMessage, createAdminClient } from "@/lib/supabase/admin";
import { getTr } from "@/i18n/server";
import { logged } from "@/lib/error-log";
import { friendlyError, validationMessage } from "@/lib/errors";
import { planById } from "@/lib/plans";
import { uuid } from "@/lib/validation";
import type { ActionResult } from "@/lib/types";

const TOKEN = /^[0-9a-f]{32}$/;

export interface InviteRow {
  id: string; token: string; store_ids: string[]; hourly_rate_cents: number;
  max_uses: number; uses: number; expires_at: string; revoked_at: string | null; created_at: string;
}

async function createInviteImpl(input: { storeIds: string[]; hourlyRateCents: number; maxUses?: number; days?: number }): Promise<ActionResult<InviteRow>> {
  const tr = await getTr();
  const owner = await ownerProfile();
  if (!owner) return { ok: false, error: tr("errors.OWNER_ONLY") };
  const parsed = z.object({
    storeIds: z.array(uuid).max(200),
    hourlyRateCents: z.number().int().min(0).max(100000),
    maxUses: z.number().int().min(1).max(100).optional(),
    days: z.number().int().min(1).max(60).optional(),
  }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("invites.invalid") };
  const v = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.from("employee_invites").insert({
    business_id: owner.business_id,
    store_ids: v.storeIds,
    hourly_rate_cents: v.hourlyRateCents,
    max_uses: v.maxUses ?? 10,
    expires_at: new Date(Date.now() + (v.days ?? 14) * 86_400_000).toISOString(),
    created_by: owner.id,
  }).select("*").single();
  if (error) return { ok: false, error: error.code === "42P01" ? tr("invites.needsUpdate") : friendlyError(error, tr) };
  revalidatePath("/employees");
  return { ok: true, data: data as InviteRow };
}

async function revokeInviteImpl(id: string): Promise<ActionResult> {
  const tr = await getTr();
  if (!(await ownerProfile())) return { ok: false, error: tr("errors.OWNER_ONLY") };
  if (!uuid.safeParse(id).success) return { ok: false, error: tr("invites.invalid") };
  const supabase = await createClient();
  const { error } = await supabase.from("employee_invites").update({ revoked_at: new Date().toISOString() }).eq("id", id);
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidatePath("/employees");
  return { ok: true, message: tr("invites.revoked") };
}

export interface InvitePreview { businessName: string; storeNames: string[]; valid: boolean; reason?: "expired" | "used" | "revoked" | "notFound" }

type AdminClient = NonNullable<Awaited<ReturnType<typeof createAdminClient>>>;

async function loadInvite(admin: AdminClient, token: string) {
  const { data } = await admin.from("employee_invites").select("*").eq("token", token).maybeSingle();
  const inv = data as (InviteRow & { business_id: string }) | null;
  if (!inv) return { inv: null, reason: "notFound" as const };
  if (inv.revoked_at) return { inv, reason: "revoked" as const };
  if (Date.parse(inv.expires_at) < Date.now()) return { inv, reason: "expired" as const };
  if (inv.uses >= inv.max_uses) return { inv, reason: "used" as const };
  return { inv, reason: null };
}

/** For the /join page (no sign-in). Shows only the business and store names. */
export async function previewInvite(token: string): Promise<InvitePreview> {
  if (!TOKEN.test(token)) return { businessName: "", storeNames: [], valid: false, reason: "notFound" };
  const admin = await createAdminClient();
  if (!admin) return { businessName: "", storeNames: [], valid: false, reason: "notFound" };
  const { inv, reason } = await loadInvite(admin, token);
  if (!inv) return { businessName: "", storeNames: [], valid: false, reason: "notFound" };
  const [{ data: biz }, { data: stores }] = await Promise.all([
    admin.from("businesses").select("name").eq("id", inv.business_id).maybeSingle(),
    inv.store_ids.length ? admin.from("stores").select("name").in("id", inv.store_ids) : Promise.resolve({ data: [] as { name: string }[] }),
  ]);
  return { businessName: biz?.name ?? "", storeNames: (stores ?? []).map((s) => s.name), valid: !reason, reason: reason ?? undefined };
}

/** The new employee joins: account, pay rate and stores, then signed in. */
async function acceptInviteImpl(input: { token: string; full_name: string; email: string; password: string }): Promise<ActionResult> {
  const tr = await getTr();
  const parsed = z.object({
    token: z.string().regex(TOKEN),
    full_name: z.string().trim().min(1, "validation.nameRequired").max(200, "validation.nameTooLong"),
    email: z.string().trim().toLowerCase().email("validation.email"),
    password: z.string().min(8, "invites.passwordShort").max(72, "validation.passwordTooLong"),
  }).safeParse(input);
  if (!parsed.success) return { ok: false, error: validationMessage(parsed.error, tr) };
  const v = parsed.data;
  const admin = await createAdminClient();
  if (!admin) return { ok: false, error: await adminKeyMissingMessage() };

  const { inv, reason } = await loadInvite(admin, v.token);
  if (!inv || reason) return { ok: false, error: tr(`invites.reason.${reason ?? "notFound"}`) };

  // Claim one use first, so a link can't be used more times than allowed.
  const { data: claimed } = await admin.from("employee_invites").update({ uses: inv.uses + 1 })
    .eq("id", inv.id).eq("uses", inv.uses).select("id").maybeSingle();
  if (!claimed) return { ok: false, error: tr("invites.busy") };
  const release = () => admin.from("employee_invites").update({ uses: inv.uses }).eq("id", inv.id).eq("uses", inv.uses + 1);

  // Plan limit (the database enforces it too).
  const [{ data: biz }, { count }] = await Promise.all([
    admin.from("businesses").select("*").eq("id", inv.business_id).single(),
    admin.from("profiles").select("id", { count: "exact", head: true }).eq("business_id", inv.business_id).eq("role", "employee").eq("active", true),
  ]);
  const max = planById((biz as { plan?: string } | null)?.plan)?.employees;
  if (max != null && (count ?? 0) >= max) { await release(); return { ok: false, error: tr("invites.full") }; }

  const { data, error } = await admin.auth.admin.createUser({
    email: v.email,
    password: v.password,
    email_confirm: true,
    app_metadata: { business_id: inv.business_id, role: "employee" },
    user_metadata: { full_name: v.full_name },
  });
  if (error || !data?.user) {
    await release();
    if (error?.message.toLowerCase().includes("already")) return { ok: false, error: tr("invites.emailTaken") };
    return { ok: false, error: tr("invites.failed") };
  }
  const id = data.user.id;
  const { data: profile } = await admin.from("profiles").select("role, business_id").eq("id", id).maybeSingle();
  if (!profile || profile.role !== "employee" || profile.business_id !== inv.business_id) {
    await admin.auth.admin.deleteUser(id).catch(() => undefined);
    await release();
    return { ok: false, error: tr("invites.failed") };
  }
  await admin.from("employee_pay").insert({ profile_id: id, business_id: inv.business_id, hourly_rate_cents: inv.hourly_rate_cents });
  if (inv.store_ids.length) {
    // Only stores that still exist in this business.
    const { data: stores } = await admin.from("stores").select("id").eq("business_id", inv.business_id).in("id", inv.store_ids);
    if (stores?.length) {
      await admin.from("store_members").insert(stores.map((s) => ({ store_id: s.id, profile_id: id, business_id: inv.business_id })));
      await admin.from("profiles").update({ default_store_id: stores[0].id }).eq("id", id);
    }
  }

  // Sign the new employee in on this device.
  const supabase = await createClient();
  await supabase.auth.signInWithPassword({ email: v.email, password: v.password });
  return { ok: true, message: tr("invites.welcome", { name: v.full_name }) };
}

export const createInvite = logged("createInvite", createInviteImpl);
export const revokeInvite = logged("revokeInvite", revokeInviteImpl);
export const acceptInvite = logged("acceptInvite", acceptInviteImpl, { logInput: false });
