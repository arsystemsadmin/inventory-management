import { colorName } from "@/lib/color-names";
import { normalizeIdentity } from "@/lib/normalize";

/**
 * Name in the other language (REQ-1, manual v1).
 *
 * The entered name is never auto-translated and never changes when the
 * app language switches. A person may type the name in the other
 * language; tapping the translate control swaps the two on screen
 * (client state only, no request) and search matches both.
 *
 * The dictionary below only ever *suggests* a translation in the edit
 * field, and only when every word is known. A suggestion is never
 * stored until the person taps to use it and saves (then it is manual).
 */

export type AltLang = "en" | "he";

const HEBREW = /[\u0590-\u05FF]/;
const LATIN = /[A-Za-z]/;

/** Language of the entered name by script; "mixed" is never guessed at. */
export function nameLang(name: string): AltLang | "mixed" | null {
  const he = HEBREW.test(name);
  const en = LATIN.test(name);
  if (he && en) return "mixed";
  if (he) return "he";
  if (en) return "en";
  return null;
}

/** The language the other-language name should be in, when it is clear. */
export function altLangFor(name: string, appLang: AltLang): AltLang {
  const lang = nameLang(name);
  if (lang === "he") return "en";
  if (lang === "en") return "he";
  // Mixed or no letters (brand + number): the other language from the
  // app's point of view — the person typing decides what to write.
  return appLang === "he" ? "en" : "he";
}

/** True when migration 39 has run for these rows (alt columns present). */
export const altNamesEnabled = (rows: { alt_name?: string | null }[]) =>
  rows.some((r) => r.alt_name !== undefined);

/** Normalize an alt-name edit into the three stored columns. */
export function altFields(
  name: string,
  altName: string | null | undefined,
  appLang: AltLang,
): { alt_name: string | null; alt_lang: AltLang | null; alt_source: "manual" | null } {
  const alt = (altName ?? "").trim().replace(/\s+/g, " ");
  if (!alt) return { alt_name: null, alt_lang: null, alt_source: null };
  return { alt_name: alt, alt_lang: altLangFor(name, appLang), alt_source: "manual" };
}

// Small product-word dictionary for suggestions. Colours/materials come
// from color-names; these are the garment/piece words it does not know.
const WORDS: [string, string][] = [
  ["shirt", "חולצה"], ["t-shirt", "חולצת טי"], ["tee", "חולצת טי"], ["top", "גופייה"],
  ["dress", "שמלה"], ["skirt", "חצאית"], ["pants", "מכנסיים"], ["trousers", "מכנסיים"],
  ["jeans", "ג׳ינס"], ["shorts", "מכנסיים קצרים"], ["jacket", "ז׳קט"], ["coat", "מעיל"],
  ["sweater", "סוודר"], ["hoodie", "קפוצ׳ון"], ["vest", "אפודה"], ["beanie", "כובע גרב"],
  ["hat", "כובע"], ["cap", "כובע מצחייה"], ["scarf", "צעיף"], ["gloves", "כפפות"],
  ["mittens", "כפפות"], ["socks", "גרביים"], ["shoes", "נעליים"], ["boots", "מגפיים"],
  ["sandals", "סנדלים"], ["belt", "חגורה"], ["bag", "תיק"], ["tote", "תיק בד"],
  ["backpack", "תיק גב"], ["wallet", "ארנק"], ["ring", "טבעת"], ["necklace", "שרשרת"],
  ["bracelet", "צמיד"], ["earrings", "עגילים"], ["pendant", "תליון"], ["watch", "שעון"],
  ["sunglasses", "משקפי שמש"], ["wool", "צמר"], ["cotton", "כותנה"], ["linen", "פשתן"],
  ["silk", "משי"], ["denim", "ג׳ינס"], ["leather", "עור"], ["canvas", "קנבס"],
  ["vintage", "וינטג׳"], ["knit", "סריג"], ["fleece", "פליז"], ["puffer", "פוך"],
  ["pullover", "סוודר"], ["crewneck", "סוודר"], ["selvedge", "סלוודג׳"],
  ["bucket", "דלי"], ["patch", "טלאי"], ["pack", "חבילה"], ["band", "להקה"],
  ["candle", "נר"], ["vase", "אגרטל"], ["bowl", "קערה"], ["plate", "צלחת"],
  ["cup", "כוס"], ["mug", "ספל"], ["lamp", "מנורה"], ["chair", "כיסא"],
  ["table", "שולחן"], ["book", "ספר"], ["toy", "צעצוע"], ["wooden", "עץ"],
  ["glass", "זכוכית"], ["ceramic", "קרמיקה"], ["silver", "כסף"], ["gold", "זהב"],
];
const EN_TO_HE = new Map(WORDS);
const HE_TO_EN = new Map<string, string>();
for (const [en, he] of WORDS) {
  for (const w of he.split(" ")) if (!HE_TO_EN.has(normalizeIdentity(w))) HE_TO_EN.set(normalizeIdentity(w), en);
  if (!HE_TO_EN.has(normalizeIdentity(he))) HE_TO_EN.set(normalizeIdentity(he), en);
}
// Construct forms and shared first words resolve to the plain garment word.
for (const [he, en] of [["חולצת", "shirt"], ["מכנסי", "pants"], ["כובע", "hat"],
  ["תיק", "bag"], ["משקפי", "sunglasses"], ["חצאית", "skirt"]] as [string, string][]) {
  HE_TO_EN.set(normalizeIdentity(he), en);
}

/**
 * A suggested other-language name, only when every word is known.
 * Returns null for brand/mixed/unknown names — never a guess.
 * The caller shows it as a tappable suggestion; it is never auto-stored.
 */
export function suggestAltName(name: string): string | null {
  const trimmed = name.trim().replace(/\s+/g, " ");
  if (!trimmed) return null;
  const lang = nameLang(trimmed);
  if (lang === "mixed" || lang === null) return null;
  // Whole-name colour/material translation first ("Black corduroy").
  const whole = colorName(trimmed, lang === "en" ? "he" : "en");
  if (whole && normalizeIdentity(whole) !== normalizeIdentity(trimmed)
    && !trimmed.split(" ").some((w) => /[A-Za-z]/.test(w) && lang === "en" && !EN_TO_HE.has(w.toLowerCase())
      && normalizeIdentity(colorName(w, "he")) === normalizeIdentity(w))) {
    return whole;
  }
  const words = trimmed.split(" ");
  const out: string[] = [];
  for (const word of words) {
    const bare = word.replace(/[.,]$/, "");
    if (/^\d+$/.test(bare)) { out.push(bare); continue; }
    if (lang === "en") {
      const hit = EN_TO_HE.get(bare.toLowerCase())
        ?? (normalizeIdentity(colorName(bare, "he")) !== normalizeIdentity(bare) ? colorName(bare, "he") : null);
      if (!hit) return null;
      out.push(hit);
    } else {
      const hit = HE_TO_EN.get(normalizeIdentity(bare))
        ?? (normalizeIdentity(colorName(bare, "en")) !== normalizeIdentity(bare) ? colorName(bare, "en") : null);
      if (!hit) return null;
      out.push(hit);
    }
  }
  const suggestion = out.join(" ");
  // English suggestions read naturally capitalized; Hebrew has no case.
  return lang === "he"
    ? suggestion.replace(/\b\w/g, (c) => c.toUpperCase())
    : suggestion;
}
