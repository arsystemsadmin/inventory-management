"use client";

/** Legal page shell, client-rendered so EN/HE flips in place (BIN-03). */
import Link from "next/link";
import { Boxes } from "lucide-react";
import { LanguageSwitcher } from "@/components/language-switcher";
import { useT } from "@/i18n/client";

/**
 * Shell for the public legal pages (/privacy, /terms). Same Kitchen table
 * language as the landing: cream page, deep-green footer, ruled lines.
 * Reachable signed out (see middleware public paths).
 */
export function LegalShell({ children }: { children: React.ReactNode }) {
  const t = useT();
  return (
    <div className="landing flex min-h-dvh flex-col">
      <header className="sticky top-0 z-40 border-b border-[var(--line)] bg-[var(--page)]/95 backdrop-blur">
        <div className="mx-auto flex min-h-14 w-full max-w-6xl flex-nowrap items-center gap-2 px-3 py-1 sm:min-h-16 sm:gap-x-4 sm:px-4">
          <Link href="/" aria-label="Binventory" className="flex min-h-11 shrink-0 items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--green)] text-white sm:size-9">
              <Boxes className="size-5" />
            </span>
            <span className="leading-tight">
              <span className="hidden text-[17px] font-semibold min-[420px]:block">Binventory</span>
              <span className="hidden text-[11px] text-[var(--muted)] sm:block">
                {t("landing.tagline1")} {t("landing.tagline2")}
              </span>
            </span>
          </Link>
          <div className="ms-auto flex shrink-0 items-center gap-1 sm:gap-1.5">
            <LanguageSwitcher className="bg-white [&_button]:min-h-11 [&_button]:min-w-9 [&_button]:px-2" />
            <Link prefetch={false} href="/login" className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg px-2 text-sm font-semibold text-[var(--green)] hover:bg-[var(--green-soft)] sm:px-3">
              {t("landing.logIn")}
            </Link>
            <Link prefetch={false} href="/signup" className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg bg-[var(--green)] px-3 text-sm font-semibold text-white hover:bg-[var(--green-deep)] sm:px-4">
              {t("landing.getStarted")}
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">{children}</main>

      <footer className="mt-16 bg-[var(--deep)] px-4 py-10 text-sm text-white/70">
        <div className="mx-auto max-w-6xl">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link prefetch={false} href="/privacy" className="inline-flex min-h-11 items-center px-2 hover:text-[var(--yellow)]">
              {t("legal.privacy.title")}
            </Link>
            <span aria-hidden="true" className="text-white/40">·</span>
            <Link prefetch={false} href="/terms" className="inline-flex min-h-11 items-center px-2 hover:text-[var(--yellow)]">
              {t("legal.terms.title")}
            </Link>
            <span aria-hidden="true" className="text-white/40">·</span>
            <a href="https://arsystems.dev" className="inline-flex min-h-11 items-center px-2 hover:text-[var(--yellow)]">
              arsystems.dev
            </a>
          </div>
          <p className="mt-4 text-xs text-white/50">{t("landing.brand.copyright", { year: new Date().getFullYear() })}</p>
        </div>
      </footer>
    </div>
  );
}
