import type { Lang } from "@/i18n/settings";

/**
 * Built-in English/Hebrew names for clothing colours, patterns and a few
 * sizes. Names are stored exactly as typed and only translated when shown,
 * so search, barcodes, past sales and card-report matching never change.
 *
 * Besides single colours ("navy blue" ↔ "נייבי") it reads combinations:
 * "Yellow and black stripes" ↔ "פסים צהוב ושחור", "blue/red" ↔ "כחול ואדום",
 * "light pink & white" ↔ "ורוד בהיר ולבן". A name is translated only when
 * every word in it is understood; otherwise it's shown exactly as typed.
 */
type Entry = { en: string; he: string; also?: string[] };

const COLORS: Entry[] = [
  { en: "Black", he: "שחור" },
  { en: "White", he: "לבן" },
  { en: "Off-white", he: "אוף-וויט", also: ["offwhite", "אוף ווייט", "אוף-ווייט"] },
  { en: "Cream", he: "קרם", also: ["שמנת"] },
  { en: "Ivory", he: "שנהב" },
  { en: "Ecru", he: "אקרו" },
  { en: "Beige", he: "בז׳", also: ["בייג׳", "בייז׳", "בז"] },
  { en: "Sand", he: "חול" },
  { en: "Camel", he: "קאמל" },
  { en: "Tan", he: "טאן" },
  { en: "Caramel", he: "קרמל" },
  { en: "Brown", he: "חום" },
  { en: "Chocolate", he: "שוקולד" },
  { en: "Coffee", he: "קפה" },
  { en: "Mocha", he: "מוקה" },
  { en: "Taupe", he: "טאופ" },
  { en: "Khaki", he: "חאקי" },
  { en: "Olive", he: "זית", also: ["olive green", "ירוק זית"] },
  { en: "Green", he: "ירוק" },
  { en: "Bottle green", he: "ירוק בקבוק" },
  { en: "Emerald", he: "אמרלד", also: ["emerald green", "ירוק אמרלד"] },
  { en: "Lime", he: "ליים" },
  { en: "Mint", he: "מנטה" },
  { en: "Petrol", he: "פטרול", also: ["teal"] },
  { en: "Turquoise", he: "טורקיז" },
  { en: "Aqua", he: "אקווה" },
  { en: "Blue", he: "כחול" },
  { en: "Light blue", he: "תכלת", also: ["baby blue", "sky blue"] },
  { en: "Navy", he: "נייבי", also: ["navy blue", "כחול נייבי"] },
  { en: "Royal blue", he: "כחול רויאל", also: ["רויאל"] },
  { en: "Cobalt", he: "כחול קובלט", also: ["cobalt blue", "קובלט"] },
  { en: "Indigo", he: "אינדיגו" },
  { en: "Denim", he: "ג׳ינס" },
  { en: "Grey", he: "אפור", also: ["gray"] },
  { en: "Charcoal", he: "אפור פחם", also: ["פחם"] },
  { en: "Silver", he: "כסוף", also: ["כסף"] },
  { en: "Gold", he: "זהב", also: ["זהוב", "golden"] },
  { en: "Rose gold", he: "רוז גולד" },
  { en: "Copper", he: "נחושת" },
  { en: "Bronze", he: "ברונזה" },
  { en: "Champagne", he: "שמפניה" },
  { en: "Red", he: "אדום" },
  { en: "Burgundy", he: "בורדו", also: ["bordeaux", "bordo"] },
  { en: "Wine", he: "יין" },
  { en: "Pink", he: "ורוד" },
  { en: "Powder pink", he: "ורוד פודרה", also: ["פודרה"] },
  { en: "Fuchsia", he: "פוקסיה", also: ["hot pink"] },
  { en: "Magenta", he: "מג׳נטה" },
  { en: "Coral", he: "קורל" },
  { en: "Salmon", he: "סלמון" },
  { en: "Peach", he: "אפרסק" },
  { en: "Apricot", he: "משמש" },
  { en: "Terracotta", he: "טרקוטה" },
  { en: "Nude", he: "ניוד", also: ["נוד"] },
  { en: "Orange", he: "כתום" },
  { en: "Mustard", he: "חרדל" },
  { en: "Yellow", he: "צהוב" },
  { en: "Lilac", he: "לילך" },
  { en: "Lavender", he: "לבנדר" },
  { en: "Purple", he: "סגול" },
  { en: "Plum", he: "שזיף" },
  { en: "Transparent", he: "שקוף", also: ["clear"] },
  { en: "Multicolour", he: "צבעוני", also: ["multicolor", "multi", "multi colour", "multi color", "multicolored", "multicoloured", "רב צבעוני"] },
];

/** Patterns: shown alone ("Striped" / "פסים") or with colours ("Yellow and black stripes" / "פסים צהוב ושחור"). */
type Pattern = { key: string; en: string; enWith: string; he: string; also?: string[] };
const PATTERNS: Pattern[] = [
  { key: "stripes", en: "Striped", enWith: "stripes", he: "פסים", also: ["stripes", "stripe", "stripy", "מפוספס", "מפוספסת", "פס"] },
  { key: "check", en: "Checked", enWith: "check", he: "משבצות", also: ["check", "checks", "checkered", "chequered", "plaid", "tartan", "משובץ", "משובצת"] },
  { key: "dots", en: "Polka dot", enWith: "polka dots", he: "נקודות", also: ["dots", "dot", "dotted", "polka dots", "polka", "מנוקד", "מנוקדת"] },
  { key: "floral", en: "Floral", enWith: "floral", he: "פרחוני", also: ["flowers", "flower", "flowery", "flower print", "floral print", "פרחים", "פרחונית"] },
  { key: "leopard", en: "Leopard", enWith: "leopard print", he: "מנומר", also: ["leopard print", "animal print", "הדפס מנומר", "נמר", "מנומרת"] },
  { key: "zebra", en: "Zebra", enWith: "zebra print", he: "זברה", also: ["zebra print", "הדפס זברה"] },
  { key: "camo", en: "Camo", enWith: "camo", he: "הסוואה", also: ["camouflage", "הדפס הסוואה"] },
  { key: "tiedye", en: "Tie-dye", enWith: "tie-dye", he: "טאי-דאי", also: ["tiedye", "טאי דאי"] },
];

const SIZES: Entry[] = [
  { en: "One size", he: "מידה אחת", also: ["onesize", "os", "free size", "one-size"] },
];

// "Light"/"dark" before (English) or after (Hebrew) a colour.
type Shade = "light" | "dark";
const SHADE_WORDS: Record<string, Shade> = {
  light: "light", pale: "light", בהיר: "light", בהירה: "light",
  dark: "dark", deep: "dark", כהה: "dark",
};
const SHADE_TEXT: Record<Shade, { en: string; he: string }> = {
  light: { en: "Light", he: "בהיר" },
  dark: { en: "Dark", he: "כהה" },
};

// Words that join colours, and filler words that add nothing ("colour", "in").
const JOINERS = new Set(["and", "&", "with", "ו", "עם"]);
const FILLERS = new Set(["color", "colour", "colors", "colours", "in", "on", "צבע", "בצבע", "צבעים", "בצבעים", "של"]);

/** Lower case, single spaces, one form of the Hebrew geresh and gershayim. */
export function normalizeName(s: string) {
  return s
    .normalize("NFC")
    .toLowerCase()
    .replace(/['’`]/g, "׳")
    .replace(/["”]/g, "״")
    .replace(/[-_]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function index<T extends { en: string; he: string; also?: string[] }>(entries: T[]) {
  const map = new Map<string, T>();
  for (const e of entries) {
    for (const n of [e.en, e.he, ...(e.also ?? [])]) map.set(normalizeName(n), e);
  }
  return map;
}
const COLOR_INDEX = index(COLORS);
const PATTERN_INDEX = index(PATTERNS);
const SIZE_INDEX = index(SIZES);
const LONGEST = 3; // longest name in words ("rose gold", "multi colour", "הדפס זברה")

type Tone = { entry: Entry; shade?: Shade };
type Parsed = { colors: Tone[]; pattern?: Pattern };

/** Reads a typed colour into its parts, or null when any word isn't understood. */
function parse(raw: string): Parsed | null {
  const tokens = normalizeName(raw)
    .replace(/\s*[/,+&|]\s*/g, " & ")
    .split(" ")
    .filter(Boolean);
  if (!tokens.length) return null;
  const colors: Tone[] = [];
  let pattern: Pattern | undefined;
  let pendingShade: Shade | undefined;

  // Longest known name starting at token i, from the given index.
  const phrase = <T,>(idx: Map<string, T>, i: number, first = tokens[i]): [T, number] | null => {
    for (let n = Math.min(LONGEST, tokens.length - i); n >= 1; n--) {
      const hit = idx.get([first, ...tokens.slice(i + 1, i + n)].join(" "));
      if (hit) return [hit, n];
    }
    return null;
  };
  const take = (i: number, first?: string): number => {
    const c = phrase(COLOR_INDEX, i, first);
    if (c) { colors.push({ entry: c[0], shade: pendingShade }); pendingShade = undefined; return c[1]; }
    const p = phrase(PATTERN_INDEX, i, first);
    if (p) { if (pattern && pattern !== p[0]) return 0; pattern = p[0]; return p[1]; }
    return 0;
  };

  for (let i = 0; i < tokens.length;) {
    const tok = tokens[i];
    const n = take(i);
    if (n) { i += n; continue; }
    const shade = SHADE_WORDS[tok];
    if (shade) {
      // English puts the shade first ("light pink"), Hebrew after ("ורוד בהיר").
      const prev = colors[colors.length - 1];
      if (/[֐-׿]/.test(tok) && prev && !prev.shade) prev.shade = shade;
      else if (!/[֐-׿]/.test(tok)) pendingShade = shade;
      else return null;
      i++; continue;
    }
    if (JOINERS.has(tok) || FILLERS.has(tok)) { i++; continue; }
    // Hebrew "and"/"in" attached to the word: "ושחור", "בפסים", "ובצבע".
    if (/^[וב]/.test(tok) && tok.length > 1) {
      const rest = tok.slice(1);
      const m = take(i, rest);
      if (m) { i += m; continue; }
      if (FILLERS.has(rest)) { i++; continue; }
    }
    return null;
  }
  if (pendingShade) return null;
  if (!colors.length && !pattern) return null;
  return { colors, pattern };
}

function toneName(t: Tone, lang: Lang) {
  const name = t.entry[lang];
  if (!t.shade) return name;
  const s = SHADE_TEXT[t.shade];
  return lang === "he" ? `${name} ${s.he}` : `${s.en} ${lower(name)}`;
}
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function joinNames(names: string[], lang: Lang) {
  if (names.length <= 1) return names[0] ?? "";
  const head = names.slice(0, -1).join(", ");
  const last = names[names.length - 1];
  return lang === "he" ? `${head} ו${last}` : `${head} and ${last}`;
}

function render(p: Parsed, lang: Lang) {
  const names = p.colors.map((c, i) => (lang === "en" && i > 0 ? lower(toneName(c, lang)) : toneName(c, lang)));
  const colors = joinNames(names, lang);
  if (!p.pattern) return colors;
  if (!colors) return p.pattern[lang];
  return lang === "he" ? `${p.pattern.he} ${colors}` : upper(`${colors} ${p.pattern.enWith}`);
}

/** A typed colour in the given language, or as typed when it isn't fully understood. */
export function colorName(color: string | null | undefined, lang?: Lang): string {
  if (!color) return "";
  if (!lang) return color;
  const p = parse(color);
  return p ? render(p, lang) : color;
}

/** A typed size in the given language (only words like "One size"; XS–XL and numbers stay as they are). */
export function sizeName(size: string | null | undefined, lang?: Lang): string {
  if (!size) return "";
  if (!lang) return size;
  const e = SIZE_INDEX.get(normalizeName(size));
  return e ? e[lang] : size;
}

/**
 * Same key for the same colour in either language ("Black" = "שחור",
 * "yellow/black stripes" = "פסים צהוב ושחור"), e.g. to group sales by colour.
 * Unknown colours key on their own text.
 */
export function colorKeyAnyLang(color: string | null | undefined) {
  if (!color) return "";
  const p = parse(color);
  if (!p) return normalizeName(color);
  const tones = p.colors.map((c) => `${normalizeName(c.entry.en)}${c.shade ? `:${c.shade}` : ""}`).join("+");
  return `@${p.pattern?.key ?? ""}|${tones}`;
}

/** Text to search a colour or size by, in both languages ("black" finds "שחור"). */
export function searchableName(value: string | null | undefined) {
  if (!value) return "";
  const p = parse(value);
  const s = SIZE_INDEX.get(normalizeName(value));
  const extra = p ? [render(p, "en"), render(p, "he")] : s ? [s.en, s.he] : [];
  return [value, ...extra].join(" ").toLowerCase();
}

/** The built-in colour and pattern names in one language, e.g. for input suggestions. */
export function knownColors(lang: Lang) {
  return [...COLORS.map((c) => c[lang]), ...PATTERNS.map((p) => p[lang])].sort((a, b) => a.localeCompare(b, lang));
}
