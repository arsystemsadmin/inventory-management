import { RootShell, rootMetadata, rootViewport } from "@/components/root-shell";
import { getLang } from "@/i18n/server";

export const viewport = rootViewport;

export async function generateMetadata() {
  return rootMetadata(await getLang());
}

export default async function Layout({ children }: { children: React.ReactNode }) {
  return <RootShell lang={await getLang()}>{children}</RootShell>;
}
