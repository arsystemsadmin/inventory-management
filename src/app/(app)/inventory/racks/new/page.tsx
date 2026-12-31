import { requireProfile } from "@/lib/auth";
import { assertLoaded } from "@/lib/load-error";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/mode";
import { loadInventory } from "@/lib/queries";
import { NewRackPhoto } from "@/components/modules/racks/new-rack-photo";
import { DemoNewRackPage } from "@/components/demo/demo-lazy";
import type { RackPhoto } from "@/lib/rack-photos";
import { brandList } from "@/lib/brands";
import { getT } from "@/i18n/server";
import { activeStoreContext } from "@/lib/store-type-server";

export async function generateMetadata() {
  const t = await getT();
  // Jewelry stores call it a stand, not a rack.
  const type = isDemoMode ? null : (await activeStoreContext(await requireProfile())).type;
  return { title: `${t("racks.newTitle", type === "jewelry" ? { context: "jewelry" } : {})} · Binventory` };
}

export default async function NewRackPage({ searchParams }: { searchParams: Promise<{ add?: string }> }) {
  const { add } = await searchParams;
  if (isDemoMode) return <DemoNewRackPage add={add} />;
  await requireProfile();
  const supabase = await createClient();
  const [{ items, stores }, existing] = await Promise.all([
    loadInventory(),
    add && /^[0-9a-f-]{36}$/i.test(add)
      ? supabase.from("rack_photos").select("*").eq("id", add).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  assertLoaded("rack-photo", existing);
  const existingPhoto = (existing.data as RackPhoto | null) ?? null;
  const categories = Array.from(new Set(items.map((i) => i.category).filter(Boolean) as string[])).sort();
  return (
    <NewRackPhoto
      key={existingPhoto?.id ?? "new"}
      stores={stores.filter((s) => s.status !== "closed").map((s) => ({ id: s.id, name: s.name, business_id: s.business_id }))}
      categories={categories}
      brands={brandList(items)}
      existing={existingPhoto}
    />
  );
}
