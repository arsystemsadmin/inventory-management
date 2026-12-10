import { requireOwner } from "@/lib/auth";
import { isDemoMode } from "@/lib/mode";
import { createClient } from "@/lib/supabase/server";
import { CardImportView } from "@/components/payments/card-import-view";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("cardImport.title")} · Binventory` };
}

/** Owners: upload the card company's transaction report and match it to card sales. */
export default async function CardImportPage() {
  const t = await getT();
  if (isDemoMode) return <p className="py-10 text-center text-muted-foreground">{t("cardImport.notInDemo")}</p>;
  await requireOwner();
  const supabase = await createClient();
  const [{ data: biz }, { data: stores }] = await Promise.all([
    supabase.from("businesses").select("timezone").single(),
    supabase.from("stores").select("id, name, status").order("name"),
  ]);
  return (
    <CardImportView
      stores={(stores ?? []).map((s) => ({ id: s.id, name: s.name }))}
      timeZone={biz?.timezone ?? "Asia/Jerusalem"}
    />
  );
}
