"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, BarChart3, Check, Loader2, RotateCcw, ShoppingBag } from "lucide-react";
import { ArSystemsSignature, BrandMark } from "@/components/brand";
import { LanguageSwitcher } from "@/components/language-switcher";
import { pitchMeta, pitchRole, startPitchDemo, switchPitchRole, type DemoRole } from "@/lib/demo/pitch";
import { useLang, useT } from "@/i18n/client";
import { cn } from "@/lib/utils";

const CHOICES: { role: DemoRole; Icon: typeof BarChart3; points: ("p1" | "p2" | "p3")[] }[] = [
  { role: "owner", Icon: BarChart3, points: ["p1", "p2", "p3"] },
  { role: "employee", Icon: ShoppingBag, points: ["p1", "p2", "p3"] },
];

/** The demo site's front door: no sign-up, one tap and you're in a working shop. */
export function TryDemo() {
  const t = useT();
  const lang = useLang();
  const router = useRouter();
  const [busy, setBusy] = useState<DemoRole | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => { setSaved(!!pitchMeta()); }, []);

  const start = async (role: DemoRole, fresh: boolean) => {
    setBusy(role);
    try {
      if (fresh || !pitchMeta()) await startPitchDemo(role, lang);
      else if (pitchRole() !== role) switchPitchRole(role);
      router.push("/app");
    } catch {
      setBusy(null);
    }
  };

  return (
    <main className="relative flex min-h-dvh flex-col items-center bg-gradient-to-b from-violet-50 to-background px-4 pb-10 pt-6 dark:from-violet-950/40">
      <LanguageSwitcher className="absolute end-4 top-4 bg-background" />
      <BrandMark size="lg" className="mt-8" />
      <span className="mt-5 rounded-full bg-violet-600 px-3 py-1 text-xs font-bold uppercase tracking-wide text-white" data-testid="try-badge">
        {t("pitch.liveDemo")}
      </span>
      <h1 className="mt-4 max-w-md text-balance text-center text-3xl font-extrabold tracking-tight">{t("pitch.headline")}</h1>
      <p className="mt-3 max-w-md text-balance text-center text-muted-foreground">{t("pitch.sub")}</p>

      <div className="mt-8 grid w-full max-w-md gap-3">
        {CHOICES.map(({ role, Icon, points }) => (
          <button key={role} type="button" disabled={!!busy} onClick={() => start(role, false)} data-testid={`try-${role}`}
            className={cn("group grid gap-3 rounded-2xl border-2 bg-card p-4 text-start shadow-sm transition active:scale-[0.99]",
              role === "owner" ? "border-violet-600" : "border-border hover:border-violet-400")}>
            <span className="flex items-center gap-3">
              <span className={cn("grid size-11 place-items-center rounded-xl", role === "owner" ? "bg-violet-600 text-white" : "bg-violet-100 text-violet-700 dark:bg-violet-900 dark:text-violet-200")}>
                <Icon className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-lg font-bold">{t(`pitch.${role}.title`)}</span>
                <span className="block text-sm text-muted-foreground">{t(`pitch.${role}.sub`)}</span>
              </span>
              {busy === role ? <Loader2 className="size-5 animate-spin" /> : <ArrowRight className="size-5 text-violet-600 transition-transform group-hover:translate-x-0.5 rtl:rotate-180" />}
            </span>
            <ul className="grid gap-1 ps-1">
              {points.map((p) => (
                <li key={p} className="flex items-start gap-2 text-sm"><Check className="mt-0.5 size-4 shrink-0 text-emerald-600" /> {t(`pitch.${role}.${p}`)}</li>
              ))}
            </ul>
          </button>
        ))}
      </div>

      {saved && (
        <button type="button" disabled={!!busy} onClick={() => start(pitchRole() ?? "owner", true)} data-testid="try-fresh"
          className="mt-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground underline">
          <RotateCcw className="size-3.5" /> {t("pitch.fresh")}
        </button>
      )}

      <p className="mt-8 max-w-sm text-center text-xs text-muted-foreground">{t("pitch.privacy")}</p>
      <ArSystemsSignature label={t("brand.builtBy")} className="mt-6 text-center" />
    </main>
  );
}
