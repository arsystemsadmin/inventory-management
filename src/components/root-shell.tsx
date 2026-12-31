import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { Toaster } from "@/components/ui/sonner";
import { ErrorNet } from "@/components/error-net";
import { NavProgress } from "@/components/nav-progress";
import { RegisterServiceWorker } from "@/components/pwa/register-sw";
import { I18nProvider } from "@/i18n/client";
import { getI18n } from "@/i18n/create";
import { dirOf, type Lang } from "@/i18n/settings";
import { Providers } from "@/app/providers";
import "@/app/globals.css";

/**
 * The <html> shell, shared by the multiple root layouts (BIN-12): public
 * pages get a static per-language root (/(en|he)/… rewritten from /,
 * /privacy, /terms by middleware), signed-in areas keep the dynamic
 * cookie-language root. First paint is always in the cookie language.
 */
export function rootMetadata(lang: Lang): Metadata {
  const t = getI18n(lang).t;
  return {
    title: "Binventory",
    description: t("meta.description"),
    applicationName: "Binventory",
    creator: "AR Systems",
    publisher: "AR Systems",
    authors: [{ name: "AR Systems", url: "https://arsystems.dev" }],
    appleWebApp: { capable: true, title: "Binventory", statusBarStyle: "default" },
    formatDetection: { telephone: false },
    icons: {
      icon: [{ url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" }, { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
      apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
    },
  };
}

export const rootViewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#f6f5f0",
};

export function RootShell({ lang, children }: { lang: Lang; children: React.ReactNode }) {
  return (
    <html lang={lang} dir={dirOf(lang)}>
      {/* eslint-disable-next-line @next/next/no-head-element -- root layout head */}
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font -- app-wide brand font */}
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600&family=Rubik:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap" />
      </head>
      <body>
        <Providers>
          <I18nProvider lang={lang}>
            <Suspense fallback={null}><NavProgress /></Suspense>
            {children}
            <Toaster />
            <ErrorNet />
            <RegisterServiceWorker />
          </I18nProvider>
        </Providers>
      </body>
    </html>
  );
}
