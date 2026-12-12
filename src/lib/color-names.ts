import type { Lang } from "@/i18n/settings";

/**
 * Built-in English/Hebrew names for common clothing colours and a few sizes.
 * Names are stored exactly as typed; they're only translated when shown, so
 * search, barcodes, past sales and card-report matching never change.
 * Anything not in this list is shown exactly as typed.
 */
type Entry = { en: string; he: string; also?: string[] };

const COLORS: Entry[] = [
  { en: "Black", he: "שחור" },
  { en: "White", he: "לבן" },
  { en: "Off-white", he: "אוף-וויט", also: ["off white", "offwhite", "אוף וויט", "אוף ווייט", "אוף-ווייט"] },
  { en: "Cream", he: "קרם" },
  { en: "Ivory", he: "שנהב" },
  { en: "Beige", he: "בז׳", also: ["בייג׳", "בייז׳", "בז"] },
  { en: "Sand", he: "חול" },
  { en: "Camel", he: "קאמל" },
  { en: "Brown", he: "חום" },
  { en: "Chocolate", he: "שוקולד" },
  { en: "Taupe", he: "טאופ" },
  { en: "Khaki", he: "חאקי" },
  { en: "Olive", he: "זית", also: ["olive green", "ירוק זית"] },
  { en: "Green", he: "ירוק" },
  { en: "Bottle green", he: "ירוק בקבוק" },
  { en: "Mint", he: "מנטה" },
  { en: "Petrol", he: "פטרול", also: ["teal"] },
  { en: "Turquoise", he: "טורקיז" },
  { en: "Blue", he: "כחול" },
  { en: "Light blue", he: "תכלת", also: ["baby blue", "sky blue"] },
  { en: "Navy", he: "נייבי", also: ["navy blue", "כחול נייבי"] },
  { en: "Royal blue", he: "כחול רויאל", also: ["רויאל"] },
  { en: "Denim", he: "ג׳ינס" },
  { en: "Grey", he: "אפור", also: ["gray"] },
  { en: "Charcoal", he: "אפור פחם", also: ["פחם"] },
  { en: "Silver", he: "כסוף", also: ["כסף"] },
  { en: "Gold", he: "זהב", also: ["זהוב", "golden"] },
  { en: "Red", he: "אדום" },
  { en: "Burgundy", he: "בורדו", also: ["bordeaux", "bordo"] },
  { en: "Wine", he: "יין" },
  { en: "Pink", he: "ורוד" },
  { en: "Fuchsia", he: "פוקסיה", also: ["hot pink"] },
  { en: "Coral", he: "קורל" },
  { en: "Peach", he: "אפרסק" },
  { en: "Nude", he: "ניוד", also: ["נוד"] },
  { en: "Orange", he: "כתום" },
  { en: "Mustard", he: "חרדל" },
  { en: "Yellow", he: "צהוב" },
  { en: "Lilac", he: "לילך" },
  { en: "Lavender", he: "לבנדר" },
  { en: "Purple", he: "סגול" },
  { en: "Leopard", he: "מנומר", also: ["leopard print", "animal print"] },
  { en: "Striped", he: "פסים", also: ["stripes", "stripe", "מפוספס"] },
  { en: "Floral", he: "פרחוני", also: ["flowers", "flower print"] },
  { en: "Checked", he: "משבצות", also: ["check", "checks", "plaid", "משובץ"] },
  { en: "Multicolour", he: "צבעוני", also: ["multicolor", "multi", "multi colour", "multi color", "multicolored", "multicoloured", "רב צבעוני"] },
];

const SIZES: Entry[] = [
  { en: "One size", he: "מידה אחת", also: ["onesize", "os", "free size", "one-size"] },
];

// "Light"/"dark" in front of (English) or after (Hebrew) a known colour.
const SHADES = {
  light: { en: "Light", he: "בהיר", heAlso: ["בהירה"] },
  dark: { en: "Dark", he: "כהה", heAlso: [] as string[] },
} as const;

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

function index(entries: Entry[]) {
  const map = new Map<string, Entry>();
  for (const e of entries) {
    for (const n of [e.en, e.he, ...(e.also ?? [])]) map.set(normalizeName(n), e);
  }
  return map;
}
const COLOR_INDEX = index(COLORS);
const SIZE_INDEX = index(SIZES);

type Match = { entry: Entry; shade?: keyof typeof SHADES };

function matchColor(raw: string): Match | null {
  const n = normalizeName(raw);
  const exact = COLOR_INDEX.get(n);
  if (exact) return { entry: exact };
  for (const [shade, words] of Object.entries(SHADES) as [keyof typeof SHADES, (typeof SHADES)[keyof typeof SHADES]][]) {
    const en = `${words.en.toLowerCase()} `;
    if (n.startsWith(en)) {
      const base = COLOR_INDEX.get(n.slice(en.length));
      if (base) return { entry: base, shade };
    }
    for (const he of [words.he, ...words.heAlso]) {
      if (n.endsWith(` ${he}`)) {
        const base = COLOR_INDEX.get(n.slice(0, -he.length - 1));
        if (base) return { entry: base, shade };
      }
    }
  }
  return null;
}

function render(m: Match, lang: Lang) {
  const name = m.entry[lang];
  if (!m.shade) return name;
  const shade = SHADES[m.shade];
  return lang === "he" ? `${name} ${shade.he}` : `${shade.en} ${name.charAt(0).toLowerCase()}${name.slice(1)}`;
}

/** A typed colour in the given language, or as typed when it isn't a known colour. */
export function colorName(color: string | null | undefined, lang?: Lang): string {
  if (!color) return "";
  if (!lang) return color;
  const m = matchColor(color);
  return m ? render(m, lang) : color;
}

/** A typed size in the given language (only words like "One size"; XS–XL and numbers stay as they are). */
export function sizeName(size: string | null | undefined, lang?: Lang): string {
  if (!size) return "";
  if (!lang) return size;
  const e = SIZE_INDEX.get(normalizeName(size));
  return e ? e[lang] : size;
}

/**
 * Same key for the same colour in either language ("Black" = "שחור"),
 * e.g. to group sales by colour. Unknown colours key on their own text.
 */
export function colorKeyAnyLang(color: string | null | undefined) {
  if (!color) return "";
  const m = matchColor(color);
  return m ? `@${normalizeName(m.entry.en)}${m.shade ? `:${m.shade}` : ""}` : normalizeName(color);
}

/** Text to search a colour or size by, in both languages ("black" finds "שחור"). */
export function searchableName(value: string | null | undefined) {
  if (!value) return "";
  const c = matchColor(value);
  const s = SIZE_INDEX.get(normalizeName(value));
  const extra = c ? [render(c, "en"), render(c, "he"), ...(c.shade ? [] : c.entry.also ?? [])] : s ? [s.en, s.he] : [];
  return [value, ...extra].join(" ").toLowerCase();
}

/** The built-in colour names in one language, e.g. for input suggestions. */
export function knownColors(lang: Lang) {
  return COLORS.map((c) => c[lang]).sort((a, b) => a.localeCompare(b, lang));
}
