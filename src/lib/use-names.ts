"use client";

import { useMemo } from "react";
import { useLang } from "@/i18n/client";
import { colorName, sizeName } from "@/lib/color-names";
import { variantLabel } from "@/lib/format";

/** Colour and size names in the app's current language (as typed when unknown). */
export function useNames() {
  const lang = useLang();
  return useMemo(() => ({
    variant: (size?: string | null, color?: string | null) => variantLabel(size, color, lang),
    color: (color?: string | null) => colorName(color, lang),
    /**
     * Like `color`, but when another saved colour shows up with the same name
     * (e.g. "Black" and "שחור"), adds what was typed so the two can be told
     * apart: "שחור (Black)".
     */
    colorAmong: (color: string | null | undefined, others: (string | null | undefined)[]) => {
      const label = colorName(color, lang);
      if (!color || label === color) return label;
      const clash = others.some((o) => o && o !== color && colorName(o, lang) === label);
      return clash ? `${label} (${color})` : label;
    },
    size: (size?: string | null) => sizeName(size, lang),
  }), [lang]);
}
