"use client";

import { useTranslation } from "react-i18next";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { LANGS, type Lang } from "@/i18n/settings";
import { setClientLang } from "@/i18n/client";

const SHORT: Record<Lang, string> = { en: "EN", he: "עב" };

/**
 * EN / עב toggle. Client-only flip (both dictionaries are bundled):
 * changeLanguage + document lang/dir + cookie, with no router.refresh,
 * so no Worker re-render or data refetch and drafts/cart/scroll survive.
 * The cookie makes the next full load render in the chosen language.
 */
export function LanguageSwitcher({ className }: { className?: string }) {
  const { i18n, t } = useTranslation();
  const current = i18n.language as Lang;

  const choose = (lang: Lang) => {
    if (lang === current) return;
    setClientLang(lang);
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
