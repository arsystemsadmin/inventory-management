import type { CSSProperties } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Banner } from "@astryxdesign/core/Banner";
import { isPitchDemo } from "@/lib/demo/pitch-flag";
import { ArSystemsSignature, BrandMark } from "@/components/brand";
import { AuthSheet } from "@/components/auth/auth-sheet";
import { StallArtwork } from "@/components/auth/stall-artwork";
import { supabaseConfigured } from "@/lib/supabase/config";
import { LanguageSwitcher } from "@/components/language-switcher";
import { getT } from "@/i18n/server";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  if (isPitchDemo) redirect("/try");
  const t = await getT();
  return (
    <main className="flex min-h-dvh flex-col bg-brand-deep">
      {/* Deep-green artwork band: brand + language on top, flat stall
          artwork below. The muted token is lifted so the "by AR Systems"
          line stays readable on green. */}
      <header
        className="relative bg-brand-deep px-4 pt-5 text-white"
        style={{ "--muted-foreground": "#c9d4c9" } as CSSProperties}
      >
        <div className="mx-auto w-full max-w-md">
          <div className="flex items-center justify-between gap-3">
            <BrandMark size="lg" />
            <LanguageSwitcher className="shrink-0 bg-background" />
          </div>
          <StallArtwork className="mt-3 block h-auto w-full" />
        </div>
      </header>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col">
        <AuthSheet>
          {!supabaseConfigured && (
            <div className="mb-4">
              <Banner status="warning" title={t("demo.notConnected")} />
            </div>
          )}
          {children}
          {/* Legal links above the quiet parent-brand signature. */}
          <div className="mt-auto pt-10 text-center">
            <p className="text-xs text-muted-foreground">
              <Link href="/privacy" className="inline-flex min-h-11 items-center px-2 font-medium text-foreground/80 underline-offset-4 hover:underline">
                {t("auth.privacy")}
              </Link>
              <span aria-hidden="true">·</span>
              <Link href="/terms" className="inline-flex min-h-11 items-center px-2 font-medium text-foreground/80 underline-offset-4 hover:underline">
                {t("auth.terms")}
              </Link>
            </p>
            <ArSystemsSignature label={t("brand.builtBy")} className="text-center" />
          </div>
        </AuthSheet>
      </div>
    </main>
  );
}
