import { requireProfile } from "@/lib/auth";
import { isDemoMode } from "@/lib/mode";
import { loadInventory } from "@/lib/queries";
import { AddPiecesView } from "@/components/inventory/add-pieces-view";
import { DemoAddPiecesPage } from "@/components/demo/demo-lazy";
import { brandList } from "@/lib/brands";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("pieces.title")} · Binventory` };
}

export default async function AddPiecesPage() {
  if (isDemoMode) return <DemoAddPiecesPage />;
  const profile = await requireProfile();
  const { items, stores } = await loadInventory();
  const categories = Array.from(new Set(items.map((i) => i.category).filter(Boolean) as string[])).sort();
  return (
    <AddPiecesView
      stores={stores.filter((s) => s.status !== "closed").map((s) => ({ id: s.id, name: s.name, business_id: s.business_id }))}
      categories={categories}
      brands={brandList(items)}
      items={items}
      isOwner={profile.role === "owner"}
    />
  );
}
