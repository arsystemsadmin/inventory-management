import { requireOwner } from "@/lib/auth";
import { isDemoMode } from "@/lib/mode";
import { ReceiptsSetupView } from "@/components/receipts/receipts-setup-view";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("receipts.setupTitle")} · Binventory` };
}

/** Settings → Receipts (owners). The form loads its settings through a server action. */
export default async function ReceiptsSetupPage() {
  if (!isDemoMode) await requireOwner();
  return <ReceiptsSetupView demo={isDemoMode} />;
}
