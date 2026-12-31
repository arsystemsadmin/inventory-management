import { requireProfile } from "@/lib/auth";
import { loadFailed, missingSchema } from "@/lib/load-error";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/mode";
import { loadInventory } from "@/lib/queries";
import { RacksView } from "@/components/modules/racks/racks-view";
import { DemoRacksPage } from "@/components/demo/demo-lazy";
import { LiveRefresh } from "@/components/live-refresh";
import type { RackPhoto } from "@/lib/rack-photos";
import { getT } from "@/i18n/server";
import { activeStoreContext } from "@/lib/store-type-server";

export async function generateMetadata() {
  const t = await getT();
  // Jewelry stores call it a stand, not a rack.
  const type = isDemoMode ? null : (await activeStoreContext(await requireProfile())).type;
  return { title: `${t("racks.title", type === "jewelry" ? { context: "jewelry" } : {})} · Binventory` };
}

export default async function RacksPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const { id } = await searchParams;
  if (isDemoMode) return <DemoRacksPage initialId={id} />;
  const profile = await requireProfile();
  const supabase = await createClient();
  const [{ items }, photosRes] = await Promise.all([
    loadInventory(),
    supabase.from("rack_photos").select("*").order("created_at", { ascending: false }),
  ]);
  if (photosRes.error && !missingSchema(photosRes.error)) loadFailed("racks", photosRes.error);
  return (
    <>
      <RacksView photos={((missingSchema(photosRes.error) ? [] : photosRes.data) ?? []) as RackPhoto[]} items={items} role={profile.role} userId={profile.id}
        initialId={id} needsUpdate={missingSchema(photosRes.error)} />
      <LiveRefresh tables={["items"]} />
    </>
  );
}
