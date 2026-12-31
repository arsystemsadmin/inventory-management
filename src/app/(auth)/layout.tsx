import { RootShell, rootMetadata, rootViewport } from "@/components/root-shell";
import { getLang } from "@/i18n/server";

export const viewport = rootViewport;

export async function generateMetadata() {
  return rootMetadata(await getLang());
}

import { redirect } from "next/navigation";
import { isPitchDemo } from "@/lib/demo/pitch-flag";
import { AuthShell } from "@/components/auth/auth-shell";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  if (isPitchDemo) redirect("/try");
  return <RootShell lang={await getLang()}><AuthShell>{children}</AuthShell></RootShell>;
}
