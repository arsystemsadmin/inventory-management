import { requireOwner } from "@/lib/auth";
import { assertLoaded } from "@/lib/load-error";
import { isDemoMode } from "@/lib/mode";
import { createClient } from "@/lib/supabase/server";
import { CardImportView } from "@/components/payments/card-import-view";
import { getT } from "@/i18n/server";
import { DemoUnavailable } from "@/components/demo-unavailable";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("cardImport.title")} · Binventory` };
}

/** Owners: upload the card company's transaction report and match it to card sales. */
export default async function CardImportPage() {
  if (isDemoMode) return <DemoUnavailable k="cardImport.notInDemo" />;
  await requireOwner();
  const supabase = await createClient();
  const [bizRes, storesRes] = await Promise.all([
    supabase.from("businesses").select("timezone").single(),
    supabase.from("stores").select("id, name, status").order("name"),
  ]);
  assertLoaded("card-import", bizRes, storesRes);
  const biz = bizRes.data; const stores = storesRes.data;
  return (
    <CardImportView
      stores={(stores ?? []).map((s) => ({ id: s.id, name: s.name }))}
      timeZone={biz?.timezone ?? "Asia/Jerusalem"}
    />
  );
}
