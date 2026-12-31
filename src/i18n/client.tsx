"use client";

import { useEffect, useRef, useState } from "react";
import type { i18n as I18n, TFunction } from "i18next";
import { I18nextProvider, initReactI18next, useTranslation } from "react-i18next";
import { createI18n, getI18n } from "./create";
import { dirOf, localeOf, LANG_COOKIE, type Lang } from "./settings";

// Instance for code that isn't a component (e.g. browser demo actions).
let current: I18n | null = null;

/**
 * One i18next instance for the whole session, created with the language the
 * server rendered first paint in. Both dictionaries are already in the
 * bundle, so switching language is a pure client flip (changeLanguage +
 * document lang/dir + cookie): no router.refresh, no Worker re-render, no
 * Supabase refetch, and drafts/cart/scroll/dialogs are untouched (BIN-03).
 * The cookie keeps the next full load / server action in the same language.
 */
export function I18nProvider({ lang, children }: { lang: Lang; children: React.ReactNode }) {
  // Server: reuse the cached per-language instance (Worker CPU is scarce).
  // Browser: a session-owned instance that changeLanguage can flip in place.
  const [i18n] = useState(() =>
    typeof window === "undefined" ? getI18n(lang, "react", [initReactI18next]) : createI18n(lang, [initReactI18next]),
  );
  current = i18n;

  // Keep <html lang/dir> in step with the live language, whichever path
  // changed it (switcher, or a server refresh rendering a new cookie value).
  useEffect(() => {
    const apply = () => {
      const live = i18n.language as Lang;
      document.documentElement.lang = live;
      document.documentElement.dir = dirOf(live);
    };
    apply();
    i18n.on("languageChanged", apply);
    return () => i18n.off("languageChanged", apply);
  }, [i18n]);

  // A server render with a different lang prop than last time (e.g. the
  // cookie changed in another tab and something refreshed) wins. A prop
  // that merely lags a client-side switch must not flip the language back.
  const prevLang = useRef(lang);
  useEffect(() => {
    if (prevLang.current !== lang) {
      prevLang.current = lang;
      if (i18n.language !== lang) void i18n.changeLanguage(lang);
    }
  }, [lang, i18n]);

  return <I18nextProvider i18n={i18n}>{children}</I18nextProvider>;
}

/**
 * Switch the app language in place: dictionary flip, document lang/dir and
 * the persisted cookie. Zero network requests; all client state survives.
 */
export function setClientLang(lang: Lang) {
  document.cookie = `${LANG_COOKIE}=${lang}; path=/; max-age=31536000; samesite=lax`;
  document.documentElement.lang = lang;
  document.documentElement.dir = dirOf(lang);
  if (current && current.language !== lang) void current.changeLanguage(lang);
}

/** The app's translation hook: `const t = useT(); t("nav.inventory")`. */
export function useT(): TFunction {
  return useTranslation().t;
}

export function useLang(): Lang {
  return useTranslation().i18n.language as Lang;
}

/** Locale for dates/times in the current language (he-IL / en-US). */
export function useLocale(): string {
  return localeOf(useLang());
}

/** The app language in browser-only code such as event handlers (not during render). */
export function clientLang(): Lang {
  return ((current?.language as Lang | undefined) ?? "en");
}

/** Translate outside React components (falls back to English before the provider mounts). */
export function tClient(key: string, options?: Record<string, unknown>): string {
  if (!current) current = getI18n("en");
  return (current.t as unknown as (k: string, o?: Record<string, unknown>) => string)(key, options);
}
