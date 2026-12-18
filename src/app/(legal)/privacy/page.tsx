import { LegalArticle } from "@/components/legal/legal-article";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("auth.privacy")} · Binventory`, description: t("legal.privacy.metaDescription") };
}

const SECTIONS = ["who", "collect", "why", "staff", "cookies", "sharing", "retention", "rights", "security", "children", "changes", "contact"] as const;

export default async function PrivacyPage() {
  const t = await getT();
  return (
    <LegalArticle
      title={t("legal.privacy.title")}
      updated={t("legal.updated")}
      intro={t("legal.privacy.intro")}
      sections={SECTIONS.map((k) => ({
        title: t(`legal.privacy.sections.${k}.title`),
        body: t(`legal.privacy.sections.${k}.body`),
      }))}
      seeAlsoLabel={t("legal.seeAlso")}
      seeAlsoHref="/terms"
      seeAlsoText={t("legal.terms.title")}
    />
  );
}
