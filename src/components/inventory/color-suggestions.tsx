"use client";

import { useMemo } from "react";
import { knownColors } from "@/lib/color-names";
import { useLang } from "@/i18n/client";

export const COLOR_LIST_ID = "known-colors";

/** <datalist> of the built-in colour names, so colour inputs suggest names the app can translate. */
export function ColorSuggestions() {
  const lang = useLang();
  const names = useMemo(() => knownColors(lang), [lang]);
  return <datalist id={COLOR_LIST_ID}>{names.map((n) => <option key={n} value={n} />)}</datalist>;
}
