import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { supabaseConfigured } from "@/lib/supabase/config";
import { getT } from "@/i18n/server";
import { ResetPasswordForm } from "./reset-password-form";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("auth.resetTitle")} · Binventory`, robots: { index: false, follow: false } };
}

/** Reached from a password-reset link (/auth/confirm signs the user in first). */
export default async function ResetPasswordPage() {
  if (!supabaseConfigured) redirect("/login");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?error=link");
  return <ResetPasswordForm email={user.email ?? ""} />;
}
