import { LegalDocument } from "@/components/legal/legal-article";
import { getI18n } from "@/i18n/create";
import { isLang } from "@/i18n/settings";

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  const t = getI18n(isLang(lang) ? lang : "en").t;
  return { title: `${t("auth.terms")} · Binventory`, description: t("legal.terms.metaDescription") };
}

const SECTIONS = ["service", "accounts", "use", "plans", "availability", "data", "staff", "ending", "liability", "changes", "law", "contact"] as const;

export default function TermsPage() {
  return <LegalDocument kind="terms" sectionKeys={SECTIONS} seeAlsoHref="/privacy" seeAlsoKind="privacy" />;
}
