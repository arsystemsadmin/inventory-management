import { LegalDocument } from "@/components/legal/legal-article";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("auth.privacy")} · Binventory`, description: t("legal.privacy.metaDescription") };
}

const SECTIONS = ["who", "collect", "why", "staff", "cookies", "sharing", "retention", "rights", "security", "children", "changes", "contact"] as const;

export default function PrivacyPage() {
  return <LegalDocument kind="privacy" sectionKeys={SECTIONS} seeAlsoHref="/terms" seeAlsoKind="terms" />;
}
