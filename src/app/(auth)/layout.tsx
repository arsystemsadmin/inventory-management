import type { CSSProperties } from "react";
import { redirect } from "next/navigation";
import { Banner } from "@astryxdesign/core/Banner";
import { isPitchDemo } from "@/lib/demo/pitch-flag";
import { ArSystemsSignature, BrandMark } from "@/components/brand";
import { supabaseConfigured } from "@/lib/supabase/config";
import { LanguageSwitcher } from "@/components/language-switcher";
import { getT } from "@/i18n/server";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  if (isPitchDemo) redirect("/try");
  const t = await getT();
  return (
    <main className="flex min-h-dvh flex-col bg-background">
      {/* Flat deep-green header band; the muted token is lifted so the
          "by AR Systems" line stays readable on green. */}
      <header
        className="relative bg-brand-deep px-4 py-6 text-white"
        style={{ "--muted-foreground": "#c9d4c9" } as CSSProperties}
      >
        <div className="mx-auto flex w-full max-w-sm items-center justify-between gap-3">
          <BrandMark size="lg" />
          <LanguageSwitcher className="shrink-0 bg-background" />
        </div>
      </header>
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-4 py-8">
        {!supabaseConfigured && (
          <div className="mb-4">
            <Banner status="warning" title={t("demo.notConnected")} />
          </div>
        )}
        {children}
        {/* Quiet parent-brand signature: who builds and stands behind the product. */}
        <ArSystemsSignature label={t("brand.builtBy")} className="mt-8 text-center" />
      </div>
    </main>
  );
}
