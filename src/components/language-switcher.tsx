"use client";

import { useRefresh } from "@/lib/nav-progress";
import { useTranslation } from "react-i18next";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { LANG_COOKIE, LANGS, type Lang } from "@/i18n/settings";

const SHORT: Record<Lang, string> = { en: "EN", he: "עב" };

/** EN / עב toggle. Saves the choice in a cookie so server-rendered text matches. */
export function LanguageSwitcher({ className }: { className?: string }) {
  const { i18n, t } = useTranslation();
  const [refresh] = useRefresh();
  const current = i18n.language as Lang;

  const choose = (lang: Lang) => {
    if (lang === current) return;
    document.cookie = `${LANG_COOKIE}=${lang}; path=/; max-age=31536000; samesite=lax`;
    // The refreshed layout switches the language (and direction) for the whole page.
    refresh();
  };

  return (
    <span className={className}>
      <SegmentedControl
        value={current}
        onChange={(value) => choose(value as Lang)}
        label={t("common.language")}
        size="lg"
      >
        {LANGS.map((l) => (
          <SegmentedControlItem key={l} value={l} label={SHORT[l]} />
        ))}
      </SegmentedControl>
    </span>
  );
}
