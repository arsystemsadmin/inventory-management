import { LegalDocument } from "@/components/legal/legal-article";
import { getI18n } from "@/i18n/create";
import { isLang } from "@/i18n/settings";

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  const t = getI18n(isLang(lang) ? lang : "en").t;
  return { title: `${t("auth.privacy")} · Binventory`, description: t("legal.privacy.metaDescription") };
}

const SECTIONS = ["who", "collect", "why", "staff", "cookies", "sharing", "retention", "rights", "security", "children", "changes", "contact"] as const;

export default function PrivacyPage() {
  return <LegalDocument kind="privacy" sectionKeys={SECTIONS} seeAlsoHref="/terms" seeAlsoKind="terms" />;
}
