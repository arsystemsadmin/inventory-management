import { LegalDocument } from "@/components/legal/legal-article";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("auth.terms")} · Binventory`, description: t("legal.terms.metaDescription") };
}

const SECTIONS = ["service", "accounts", "use", "plans", "availability", "data", "staff", "ending", "liability", "changes", "law", "contact"] as const;

export default function TermsPage() {
  return <LegalDocument kind="terms" sectionKeys={SECTIONS} seeAlsoHref="/privacy" seeAlsoKind="privacy" />;
}
