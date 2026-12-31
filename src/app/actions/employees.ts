"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { adminKeyMissingMessage, createAdminClient } from "@/lib/supabase/admin";
import { ownerProfile } from "@/lib/auth";
import { friendlyAuthError, friendlyError, validationMessage } from "@/lib/errors";
import type { ActionResult } from "@/lib/types";

import { createEmployeeSchema as createSchema, updateEmployeeSchema } from "@/lib/validation";
import { getTr } from "@/i18n/server";
import { logged } from "@/lib/error-log";
import { planById } from "@/lib/plans";
import { employeeEmail, employeePassword, oneTimeCode, usernameBase } from "@/lib/employee-login";

async function createEmployeeImpl(input: unknown): Promise<ActionResult<{ username: string; code: string }>> {
  const tr = await getTr();
  const owner = await ownerProfile();
  if (!owner) return { ok: false, error: tr("errors.OWNER_ONLY") };
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: validationMessage(parsed.error, tr) };
  const v = parsed.data;

  // Plan limit first: the database enforces it too, but failing inside the
  // sign-up step would only give a vague "database error" from the auth server.
  {
    const supabase = await createClient();
    const [{ data: biz }, { count }] = await Promise.all([
      supabase.from("businesses").select("*").single(),
      supabase.from("profiles").select("id", { count: "exact", head: true }).eq("role", "employee").eq("active", true),
    ]);
    const max = planById((biz as { plan?: string } | null)?.plan)?.employees;
    if (max != null && (count ?? 0) >= max) return { ok: false, error: tr("errors.PLAN_LIMIT_EMPLOYEES") };
  }

  // Service role ONLY for the auth admin call. business_id goes in
  // app_metadata (not user-editable); the DB trigger creates the profile.
  const admin = await createAdminClient();
  if (!admin) return { ok: false, error: await adminKeyMissingMessage() };

  // No email/password from the owner: generate a username + one-time code.
  let username: string | undefined;
  let code: string | undefined;
  let email = v.email;
  let password = v.password;
  if (!email) {
    const supabase0 = await createClient();
    const [{ data: biz }, { data: taken }] = await Promise.all([
      supabase0.from("businesses").select("name").single(),
      supabase0.from("profiles").select("username").not("username", "is", null),
    ]);
    const base = usernameBase(v.full_name, (biz as { name?: string } | null)?.name ?? "");
    const used = new Set((taken ?? []).map((r) => (r as { username: string }).username));
    username = base;
    for (let n = 2; used.has(username); n++) username = `${base}${n}`;
    code = oneTimeCode();
    email = employeeEmail(username);
    password = employeePassword(code);
  }

  let data, error;
  try {
    ({ data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: { business_id: owner.business_id, role: "employee", ...(username ? { username } : {}) },
      user_metadata: { full_name: v.full_name },
    }));
  } catch (e) {
    console.error("createUser failed", e);
    return { ok: false, error: tr("errors.authUnreachable") };
  }
  if (error || !data?.user) {
    console.error("createUser error", error);
    return { ok: false, error: friendlyAuthError(error, tr, "errors.createUserFailed") };
  }

  // Everything else as the owner, through RLS.
  const supabase = await createClient();
  const id = data.user.id;

  // The DB trigger must have created an employee profile in *this* business
  // (RLS: the owner can only read their own business's profiles).
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", id).maybeSingle();
  if (!profile || profile.role !== "employee") {
    await admin.auth.admin.deleteUser(id).catch(() => undefined);
    return { ok: false, error: tr("errors.profileSetupFailed") };
  }
  const { error: payErr } = await supabase.from("employee_pay")
    .insert({ profile_id: id, business_id: owner.business_id, hourly_rate_cents: v.hourly_rate_cents });
  if (payErr) return { ok: false, error: friendlyError(payErr, tr) };
  if (v.store_ids.length) {
    const { error: memErr } = await supabase.from("store_members")
      .insert(v.store_ids.map((store_id) => ({ store_id, profile_id: id, business_id: owner.business_id })));
    if (memErr) return { ok: false, error: friendlyError(memErr, tr) };
  }
  revalidatePath("/employees");
  return { ok: true, data: username && code ? { username, code } : undefined,
    message: tr("toasts.employeeCreated", { name: v.full_name, email: username ?? v.email }) };
}

async function updateEmployeeImpl(input: unknown): Promise<ActionResult> {
  const tr = await getTr();
  const owner = await ownerProfile();
  if (!owner) return { ok: false, error: tr("errors.OWNER_ONLY") };
  const parsed = updateEmployeeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: validationMessage(parsed.error, tr) };
  const v = parsed.data;
  const supabase = await createClient();

  const { error: nameErr } = await supabase.from("profiles").update({ full_name: v.full_name }).eq("id", v.profile_id);
  if (nameErr) return { ok: false, error: friendlyError(nameErr, tr) };
  // Changing the rate never rewrites history: shifts keep their snapshot.
  const { error: payErr } = await supabase.from("employee_pay")
    .upsert({ profile_id: v.profile_id, business_id: owner.business_id, hourly_rate_cents: v.hourly_rate_cents });
  if (payErr) return { ok: false, error: friendlyError(payErr, tr) };

  const { data: current } = await supabase.from("store_members").select("store_id").eq("profile_id", v.profile_id);
  const have = new Set((current ?? []).map((r) => r.store_id));
  const want = new Set(v.store_ids);
  const add = [...want].filter((s) => !have.has(s));
  const remove = [...have].filter((s) => !want.has(s));
  if (remove.length) {
    const { error } = await supabase.from("store_members").delete().eq("profile_id", v.profile_id).in("store_id", remove);
    if (error) return { ok: false, error: friendlyError(error, tr) };
  }
  if (add.length) {
    const { error } = await supabase.from("store_members")
      .insert(add.map((store_id) => ({ store_id, profile_id: v.profile_id, business_id: owner.business_id })));
    if (error) return { ok: false, error: friendlyError(error, tr) };
  }
  revalidatePath("/employees");
  revalidatePath("/stores", "layout");
  return { ok: true, message: tr("toasts.employeeUpdated") };
}

async function setEmployeeActiveImpl(profileId: string, active: boolean): Promise<ActionResult> {
  const tr = await getTr();
  if (!(await ownerProfile())) return { ok: false, error: tr("errors.OWNER_ONLY") };
  if (!z.string().uuid().safeParse(profileId).success) return { ok: false, error: tr("errors.invalidEmployee") };
  const supabase = await createClient();
  // RLS guarantees this only matches an employee in the owner's business.
  const { data, error } = await supabase.from("profiles").update({ active })
    .eq("id", profileId).eq("role", "employee").select("id");
  if (error) return { ok: false, error: friendlyError(error, tr) };
  if (!data?.length) return { ok: false, error: tr("errors.employeeNotFound") };

  // Deactivated users get no data via RLS already; also block sign-in.
  const admin = await createAdminClient();
  if (!admin) return { ok: false, error: tr("errors.banSkipped") };
  const { error: banErr } = await admin.auth.admin
    .updateUserById(profileId, { ban_duration: active ? "none" : "876000h" })
    .catch((e: unknown) => ({ error: e instanceof Error ? e : new Error(String(e)) }));
  if (banErr) {
    console.error("ban update failed", banErr);
    return { ok: false, error: tr("errors.banFailed") };
  }
  revalidatePath("/employees");
  return { ok: true, message: active ? tr("toasts.employeeReactivated") : tr("toasts.employeeDeactivated") };
}

/** Owner: new one-time code for an employee (forgot PIN / new phone). */
async function resetEmployeeCodeImpl(profileId: string): Promise<ActionResult<{ username: string; code: string }>> {
  const tr = await getTr();
  if (!(await ownerProfile())) return { ok: false, error: tr("errors.OWNER_ONLY") };
  if (!z.string().uuid().safeParse(profileId).success) return { ok: false, error: tr("errors.invalidEmployee") };
  const supabase = await createClient();
  const { data: profile } = await supabase.from("profiles")
    .select("username").eq("id", profileId).eq("role", "employee").maybeSingle();
  const username = (profile as { username?: string } | null)?.username;
  if (!username) return { ok: false, error: tr("errors.employeeNotFound") };
  const admin = await createAdminClient();
  if (!admin) return { ok: false, error: await adminKeyMissingMessage() };
  const code = oneTimeCode();
  const { error } = await admin.auth.admin.updateUserById(profileId, { password: employeePassword(code) });
  if (error) return { ok: false, error: friendlyAuthError(error, tr, "errors.createUserFailed") };
  await supabase.from("profiles").update({ pin_set: false }).eq("id", profileId);
  revalidatePath("/employees");
  return { ok: true, data: { username, code } };
}

// Failures are recorded in the developer error log (see src/lib/error-log.ts).
export const createEmployee = logged("createEmployee", createEmployeeImpl, { logInput: false });
export const updateEmployee = logged("updateEmployee", updateEmployeeImpl);
export const setEmployeeActive = logged("setEmployeeActive", setEmployeeActiveImpl);
export const resetEmployeeCode = logged("resetEmployeeCode", resetEmployeeCodeImpl);
