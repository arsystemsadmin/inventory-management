import { redirect } from "next/navigation";
import { isPitchDemo } from "@/lib/demo/pitch-flag";
import { LandingView } from "@/components/landing/landing-view";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("landing.metaTitle"), description: t("landing.metaDescription") };
}

export default function LandingPage() {
  if (isPitchDemo) redirect("/try");
  return <LandingView />;
}
