import { cookies } from "next/headers";
import { requireProfile } from "@/lib/auth";
import { loadInventory } from "@/lib/queries";
import { isDemoMode } from "@/lib/mode";
import { ACTIVE_STORE_COOKIE } from "@/lib/active-store-cookie";
import { LabelsView } from "@/components/barcodes/labels-view";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("labels.title")} · Binventory` };
}

/** Printable barcode labels for a store, a product or one color. */
export default async function LabelsPage({ searchParams }: { searchParams: Promise<{ store?: string; name?: string; color?: string; ids?: string }> }) {
  const sp = await searchParams;
  if (isDemoMode) {
    const t = await getT();
    return <p className="py-10 text-center text-muted-foreground">{t("labels.notInDemo")}</p>;
  }
  await requireProfile();
  const { items, stores } = await loadInventory();
  const cookieStore = (await cookies()).get(ACTIVE_STORE_COOKIE)?.value;
  const openStores = stores.filter((s) => s.status !== "closed");
  const store = [sp.store, cookieStore].find((id) => id && openStores.some((s) => s.id === id)) ?? openStores[0]?.id ?? "";
  return (
    <LabelsView
      items={items.filter((i) => !i.archived)}
      stores={openStores.map((s) => ({ id: s.id, name: s.name }))}
      initialStore={store}
      initialName={sp.name ?? ""}
      initialColor={sp.color ?? ""}
      initialIds={(sp.ids ?? "").split(",").filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 200)}
    />
  );
}
