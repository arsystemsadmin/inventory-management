import { redirect } from "next/navigation";
import { isPitchDemo } from "@/lib/demo/pitch-flag";
import { LandingView } from "@/components/landing/landing-view";
import { getI18n } from "@/i18n/create";
import { isLang } from "@/i18n/settings";

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  const t = getI18n(isLang(lang) ? lang : "en").t;
  return { title: t("landing.metaTitle"), description: t("landing.metaDescription") };
}

export default function LandingPage() {
  if (isPitchDemo) redirect("/try");
  return <LandingView />;
}
