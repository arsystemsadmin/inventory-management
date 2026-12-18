import { redirect } from "next/navigation";
import { isDemoMode } from "@/lib/mode";
import { TryDemo } from "@/components/demo/try-demo";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("pitch.metaTitle")} · Binventory`, description: t("pitch.metaDescription") };
}

/** Start screen of the demo site: pick owner or employee and you're in. */
export default function TryPage() {
  if (!isDemoMode) redirect("/");
  return <TryDemo />;
}
