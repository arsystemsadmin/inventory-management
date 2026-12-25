import { ForgotPasswordForm } from "./forgot-password-form";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("auth.forgotTitle")} · Binventory`, robots: { index: false, follow: false } };
}

export default function ForgotPasswordPage() {
  return <ForgotPasswordForm />;
}
