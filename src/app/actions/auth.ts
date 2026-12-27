"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { supabaseConfigured } from "@/lib/supabase/config";

export type AuthFormState = { error?: string; message?: string } | undefined;

import { forgotPasswordSchema, loginSchema, resetPasswordSchema, signupSchema } from "@/lib/validation";
import { getTr } from "@/i18n/server";
import { logged } from "@/lib/error-log";
import { employeeEmail, employeePassword } from "@/lib/employee-login";
import { createAdminClient } from "@/lib/supabase/admin";

function safeNext(next: string | undefined) {
  // Only allow same-site relative paths (no "//evil.com" open redirects).
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/app";
}

async function loginImpl(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const tr = await getTr();
  if (!supabaseConfigured) return { error: tr("demo.notConnected") };
  const parsed = loginSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: tr(parsed.error.issues[0].message) };

  const supabase = await createClient();
  const identifier = parsed.data.email.trim().toLowerCase();
  const isUsername = !identifier.includes("@");
  const { data: signIn, error } = await supabase.auth.signInWithPassword({
    email: isUsername ? employeeEmail(identifier) : identifier,
    password: isUsername ? employeePassword(parsed.data.password.trim()) : parsed.data.password,
  });
  if (error) {
    return { error: error.message.includes("banned") ? tr("errors.ACCOUNT_INACTIVE") : tr("errors.INVALID_CREDENTIALS") };
  }
  // First login with the one-time code: set a personal PIN before anything else.
  if (isUsername && signIn.user) {
    const { data: profile } = await supabase.from("profiles")
      .select("pin_set").eq("id", signIn.user.id).maybeSingle();
    if (profile && (profile as { pin_set?: boolean }).pin_set === false) redirect("/set-pin");
  }
  redirect(safeNext(parsed.data.next));
}

async function signupImpl(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const tr = await getTr();
  if (!supabaseConfigured) return { error: tr("demo.notConnected") };
  const parsed = signupSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: tr(parsed.error.issues[0].message) };

  const supabase = await createClient();
  const h = await headers();
  const origin = h.get("origin") ?? `https://${h.get("host")}`;
  // The on_auth_user_created trigger creates the business + owner profile
  // in the same transaction as the auth user.
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: { full_name: parsed.data.full_name, business_name: parsed.data.business_name },
      emailRedirectTo: `${origin}/auth/callback`,
    },
  });
  if (error) return { error: error.message };
  if (!data.session) {
    return { message: tr("auth.checkEmail") };
  }
  redirect("/app");
}

/**
 * Email a password-reset link. The link lands on /auth/callback, which
 * exchanges the code for a session and opens /reset-password. The reply
 * is the same whether or not the account exists.
 */
async function requestPasswordResetImpl(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const tr = await getTr();
  if (!supabaseConfigured) return { error: tr("demo.notConnected") };
  const parsed = forgotPasswordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: tr(parsed.error.issues[0].message) };

  const supabase = await createClient();
  const h = await headers();
  const origin = h.get("origin") ?? `https://${h.get("host")}`;
  await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${origin}/auth/callback?next=/reset-password`,
  });
  return { message: tr("auth.resetSent") };
}

/** Set a new password for the user signed in by a recovery link (/auth/confirm). */
async function resetPasswordImpl(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const tr = await getTr();
  if (!supabaseConfigured) return { error: tr("demo.notConnected") };
  const parsed = resetPasswordSchema.safeParse({ password: formData.get("password"), confirm: formData.get("confirm") });
  if (!parsed.success) return { error: tr(parsed.error.issues[0].message) };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: tr("auth.linkExpired") };
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    // e.g. "New password should be different from the old password."
    if (error.code === "same_password") return { error: tr("auth.samePassword") };
    if (error.code === "weak_password") return { error: tr("auth.weakPassword") };
    return { error: tr("auth.resetFailed") };
  }
  redirect("/app");
}

export async function logout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

// Failures are recorded in the developer error log (see src/lib/error-log.ts).
export const login = logged("login", loginImpl, { logInput: false });
export const signup = logged("signup", signupImpl, { logInput: false });
export const resetPassword = logged("resetPassword", resetPasswordImpl, { logInput: false });
export const requestPasswordReset = logged("requestPasswordReset", requestPasswordResetImpl, { logInput: false });

/** Employee sets their own PIN after first login with the one-time code. */
export async function setEmployeePin(pin: string): Promise<{ error?: string }> {
  const tr = await getTr();
  if (!/^\d{4,6}$/.test(pin)) return { error: tr("auth.pinInvalid") };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: tr("errors.INVALID_CREDENTIALS") };
  const { error } = await supabase.auth.updateUser({ password: employeePassword(pin) });
  if (error) return { error: error.message };
  const admin = await createAdminClient();
  if (admin) await admin.from("profiles").update({ pin_set: true }).eq("id", user.id);
  return {};
}
