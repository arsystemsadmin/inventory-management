import { LoginForm } from "./login-form";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("auth.signIn")} · Binventory` };
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next, error } = await searchParams;
  return <LoginForm next={next} noticeKey={error === "inactive" ? "auth.deactivated" : error === "link" ? "auth.linkExpired" : undefined} />;
}
