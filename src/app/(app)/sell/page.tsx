import { requireProfile } from "@/lib/auth";
import { loadInventory } from "@/lib/queries";
import { isDemoMode } from "@/lib/mode";
import { SellView } from "@/components/views/sell-view";
import { LiveRefresh } from "@/components/live-refresh";
import { DemoSellPage } from "@/components/demo/demo-pages";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("nav.sell")} · Binventory` };
}

export default async function SellPage() {
  if (isDemoMode) return <DemoSellPage />;
  await requireProfile();
  const { items, stores } = await loadInventory();
  return (
    <>
      <SellView items={items} stores={stores} />
      <LiveRefresh tables={["items", "stores"]} />
    </>
  );
}
