import { notFound } from "next/navigation";
import { RootShell, rootMetadata, rootViewport } from "@/components/root-shell";
import { isLang, LANGS } from "@/i18n/settings";

/**
 * Static per-language root for public pages (BIN-12). Middleware rewrites
 * /, /privacy and /terms to /en/… or /he/… from the language cookie (or
 * Accept-Language), so first paint keeps the saved language while the
 * HTML itself is prerendered once per language and edge-cacheable.
 */
export const dynamicParams = false;
export const viewport = rootViewport;

export function generateStaticParams() {
  return LANGS.map((lang) => ({ lang }));
}

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  return rootMetadata(isLang(lang) ? lang : "en");
}

export default async function PublicLayout({
  children, params,
}: { children: React.ReactNode; params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  return <RootShell lang={lang}>{children}</RootShell>;
}
