/**
 * Shared Hebrew/English text normalization (BIN-17).
 *
 * One identity rule everywhere a product name, size or color is compared
 * (rename clash pre-flight, duplicate/skip-existing checks, catalog keys,
 * product grouping, Quick setup duplicate colors) and one search rule
 * everywhere the user types a query (Inventory, Sell, QuickSell, catalog,
 * labels, copy picker, unknown-barcode link search, sales).
 *
 * Identity: the same word typed slightly differently is the same product —
 * geresh variants (׳ vs ' vs ’), gershayim (״ vs "), double spaces, NBSP
 * and other Unicode spaces, invisible RTL/bidi marks, niqqud (vowel
 * points) and letter case do not split a product in two. Final letters
 * (ךםןףץ) stay distinct for identity: they are part of the spelling.
 *
 * Search: everything identity does, plus final-letter folding (typing
 * לבנ finds לבן), hyphen/underscore/slash read as spaces, and geresh /
 * gershayim ignored (מקט finds מק״ט). Multi-token queries match token by
 * token across all fields, so "חולצה שחור" finds the black shirt even
 * though the color lives in a different field than the name.
 */

// Invisible direction/zero-width marks keyboards and paste can smuggle in.
const BIDI_MARKS = /[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
// Niqqud and cantillation: U+0591–U+05BD, U+05BF, U+05C1–U+05C2, U+05C4–U+05C7.
const NIQQUD = /[\u0591-\u05bd\u05bf\u05c1-\u05c2\u05c4-\u05c7]/g;
const GERESH_VARIANTS = /['\u2019\u2018`\u00b4]/g;
const GERSHAYIM_VARIANTS = /["\u201c\u201d]/g;
const MAQAF = /\u05be/g; // Hebrew hyphen ־ reads as a plain hyphen.

/** Identity form of a name/size/color: equal means "the same variation". */
export function normalizeIdentity(v: string | null | undefined): string {
  return (v ?? "")
    .normalize("NFC")
    .replace(BIDI_MARKS, "")
    .replace(NIQQUD, "")
    .replace(GERESH_VARIANTS, "׳")
    .replace(GERSHAYIM_VARIANTS, "״")
    .replace(MAQAF, "-")
    .toLowerCase()
    .replace(/\s+/g, " ") // NBSP and friends collapse with plain spaces
    .trim();
}

export const sameIdentity = (a: string | null | undefined, b: string | null | undefined) =>
  normalizeIdentity(a) === normalizeIdentity(b);

const FINAL_FOLD: Record<string, string> = { "ך": "כ", "ם": "מ", "ן": "נ", "ף": "פ", "ץ": "צ" };

/** Search form: identity plus final-letter folding and separator folding. */
export function normalizeSearch(v: string | null | undefined): string {
  return normalizeIdentity(v)
    .replace(/[ךםןףץ]/g, (c) => FINAL_FOLD[c])
    .replace(/[׳״]/g, "")
    .replace(/[-_/\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * True when every token of the query appears in the combined fields.
 * Fields may be raw values or pre-built searchable text (both languages
 * of a color, category, tags) — everything is normalized here, so color
 * search is symmetric: "black" finds שחור and "שחור" finds Black when the
 * caller passes searchableName(color).
 */
export function matchesSearch(
  query: string | null | undefined,
  fields: (string | null | undefined)[],
): boolean {
  const tokens = normalizeSearch(query).split(" ").filter(Boolean);
  if (!tokens.length) return true;
  const haystack = normalizeSearch(fields.filter(Boolean).join(" "));
  return tokens.every((tok) => haystack.includes(tok));
}
