import { requireProfile } from "@/lib/auth";
import { assertLoaded } from "@/lib/load-error";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/mode";
import { SettingsView } from "@/components/views/settings-view";
import { SignOutButton } from "@/components/settings/sign-out-button";
import { DemoSettingsPage } from "@/components/demo/demo-lazy";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("nav.settings")} · Binventory` };
}

export default async function SettingsPage() {
  if (isDemoMode) return <DemoSettingsPage />;
  const profile = await requireProfile();
  const supabase = await createClient();
  const bizRes = await supabase.from("businesses").select("name").single();
  assertLoaded("settings", bizRes);
  const business = bizRes.data;
  return (
    <SettingsView
      profile={profile}
      businessName={business?.name ?? ""}
      signOut={<SignOutButton />}
    />
  );
}
