import { LegalArticle } from "@/components/legal/legal-article";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("auth.terms")} · Binventory`, description: t("legal.terms.metaDescription") };
}

const SECTIONS = ["service", "accounts", "use", "plans", "availability", "data", "staff", "ending", "liability", "changes", "law", "contact"] as const;

export default async function TermsPage() {
  const t = await getT();
  return (
    <LegalArticle
      title={t("legal.terms.title")}
      updated={t("legal.updated")}
      intro={t("legal.terms.intro")}
      sections={SECTIONS.map((k) => ({
        title: t(`legal.terms.sections.${k}.title`),
        body: t(`legal.terms.sections.${k}.body`),
      }))}
      seeAlsoLabel={t("legal.seeAlso")}
      seeAlsoHref="/privacy"
      seeAlsoText={t("legal.privacy.title")}
    />
  );
}
