import type { Lang } from "@/i18n/settings";
import { normalizeIdentity } from "@/lib/normalize";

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
  { en: "Off-white", he: "אוף-וויט", also: ["offwhite", "אוף ווייט", "אוף-ווייט", "אופייט", "אוף וייט", "אופוויט", "אוף ווית"] },
  { en: "Cream", he: "קרם", also: ["שמנת"] },
  { en: "Ivory", he: "שנהב" },
  { en: "Ecru", he: "אקרו" },
  { en: "Beige", he: "בז׳", also: ["בייג׳", "בייז׳", "בז"] },
  { en: "Sand", he: "חול" },
  { en: "Stone", he: "אבן" },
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
  { en: "Royal blue", he: "כחול רויאל", also: ["royal", "רויאל", "רואייל", "כחול רואייל", "רוייאל", "כחול רוייאל"] },
  { en: "Cobalt", he: "כחול קובלט", also: ["cobalt blue", "קובלט"] },
  { en: "Indigo", he: "אינדיגו" },
  { en: "Denim", he: "ג׳ינס", also: ["jeans", "jean", "גינס"] },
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
type Pattern = { key: string; en: string; enWith: string; adj: string; he: string; also?: string[] };
const PATTERNS: Pattern[] = [
  { key: "stripes", en: "Striped", enWith: "stripes", adj: "striped", he: "פסים", also: ["stripes", "stripe", "stripy", "מפוספס", "מפוספסת", "פס"] },
  { key: "check", en: "Checked", enWith: "check", adj: "checkered", he: "משבצות", also: ["check", "checks", "checkered", "chequered", "plaid", "tartan", "משובץ", "משובצת", "דמקה"] },
  { key: "houndstooth", en: "Houndstooth", enWith: "houndstooth", adj: "houndstooth", he: "פיפיתה", also: ["pepita", "dogtooth", "פפיטה", "פיפיטה"] },
  { key: "dots", en: "Polka dot", enWith: "polka dots", adj: "polka dot", he: "נקודות", also: ["dots", "dot", "dotted", "polka dots", "polka", "מנוקד", "מנוקדת"] },
  { key: "floral", en: "Floral", enWith: "floral", adj: "floral", he: "פרחוני", also: ["flowers", "flower", "flowery", "flower print", "floral print", "פרחים", "פרחונית"] },
  { key: "leopard", en: "Leopard", enWith: "leopard print", adj: "leopard", he: "מנומר", also: ["leopard print", "animal print", "הדפס מנומר", "נמר", "מנומרת"] },
  { key: "zebra", en: "Zebra", enWith: "zebra print", adj: "zebra", he: "זברה", also: ["zebra print", "הדפס זברה"] },
  { key: "camo", en: "Camo", enWith: "camo", adj: "camo", he: "הסוואה", also: ["camouflage", "הדפס הסוואה"] },
  { key: "tiedye", en: "Tie-dye", enWith: "tie-dye", adj: "tie-dye", he: "טאי-דאי", also: ["tiedye", "טאי דאי"] },
];

/**
 * Other words a colour name can have:
 * - material: after the colours ("Black corduroy" / "שחור קורדרוי")
 * - finish: before the colours in English ("Sparkly silver" / "כסף נוצץ")
 * - feature: "with …" ("Black with holes" / "שחור עם חורים")
 * - trim: a part in its own colour ("with red collar" / "צווארון אדום")
 * - style: describes the pattern ("Thin stripes" / "פסים דקים")
 */
type WordKind = "material" | "finish" | "feature" | "trim" | "style";
type Word = { key: string; kind: WordKind; en: string; he: string; also?: string[]; order?: number };
const WORDS: Word[] = [
  { key: "corduroy", kind: "material", en: "Corduroy", he: "קורדרוי", also: ["cord", "קורדורוי", "קורדוריי"] },
  { key: "velvet", kind: "material", en: "Velvet", he: "קטיפה", also: ["velour", "קטיפתי", "קטיפתית"] },
  { key: "mesh", kind: "material", en: "Mesh", he: "רשת", also: ["net", "netting", "fishnet"] },
  { key: "lace", kind: "material", en: "Lace", he: "תחרה" },
  { key: "lurex", kind: "material", en: "Lurex", he: "לורקס" },
  { key: "fauxleather", kind: "material", en: "Faux leather", he: "דמוי עור", also: ["leather look", "vegan leather", "pu leather", "עור מלאכותי", "עור אקולוגי"] },
  { key: "leather", kind: "material", en: "Leather", he: "עור" },
  { key: "satin", kind: "material", en: "Satin", he: "סאטן", also: ["סטן"] },
  { key: "knit", kind: "material", en: "Knit", he: "סריג", also: ["knitted", "סרוג", "סרוגה"] },
  { key: "linen", kind: "material", en: "Linen", he: "פשתן" },
  { key: "sequin", kind: "material", en: "Sequin", he: "פאייטים", also: ["sequins", "sequined", "פייטים", "פאייטים"] },
  { key: "fur", kind: "material", en: "Faux fur", he: "פרווה", also: ["fur", "פרוותי"] },
  { key: "sparkly", kind: "finish", en: "Sparkly", he: "נוצץ", also: ["sparkle", "glitter", "glittery", "shimmer", "נוצצת", "נוצצים", "נצנצים", "נצנץ"] },
  { key: "shiny", kind: "finish", en: "Shiny", he: "מבריק", also: ["gloss", "glossy", "מבריקה"] },
  { key: "metallic", kind: "finish", en: "Metallic", he: "מטאלי", also: ["מטאלית"] },
  { key: "holes", kind: "feature", en: "holes", he: "חורים", also: ["ripped", "distressed", "חור", "קרוע", "קרועים"] },
  { key: "shapes", kind: "feature", en: "shapes", he: "צורות", also: ["shape", "geometric", "צורה"] },
  { key: "print", kind: "feature", en: "print", he: "הדפס", also: ["printed", "מודפס"] },
  { key: "embroidery", kind: "feature", en: "embroidery", he: "רקמה", also: ["embroidered", "רקום", "רקומה"] },
  { key: "collar", kind: "trim", en: "collar", he: "צווארון", also: ["צוארון", "צווארן"] },
  { key: "ribbon", kind: "trim", en: "ribbon", he: "סרט", also: ["tape", "סרטים"] },
  { key: "sleeves", kind: "trim", en: "sleeves", he: "שרוולים", also: ["sleeve", "שרוול"] },
  { key: "buttons", kind: "trim", en: "buttons", he: "כפתורים", also: ["button", "כפתור"] },
  { key: "thin", kind: "style", en: "thin", he: "דקים", also: ["narrow", "pin", "דק", "דקה", "דקות"], order: 1 },
  { key: "thick", kind: "style", en: "thick", he: "עבים", also: ["wide", "bold", "עבה", "עבות", "רחבים", "רחבות"], order: 1 },
  { key: "wavy", kind: "style", en: "wavy", he: "עקומים", also: ["curved", "עקום", "עקומות", "גליים", "גלי"], order: 2 },
  { key: "vertical", kind: "style", en: "vertical", he: "לאורך", also: ["מאונכים", "אנכיים"], order: 3 },
  { key: "horizontal", kind: "style", en: "horizontal", he: "לרוחב", also: ["אופקיים", "רוחב"], order: 3 },
  { key: "diagonal", kind: "style", en: "diagonal", he: "באלכסון", also: ["אלכסוני", "אלכסוניים"], order: 3 },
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

/**
 * Shared identity normalization (BIN-17: geresh variants, double space,
 * NBSP, RTL marks, niqqud), with hyphens read as spaces for colour names.
 */
export function normalizeName(s: string) {
  return normalizeIdentity(s).replace(/[-_]/g, " ").replace(/\s+/g, " ").trim();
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
const WORD_INDEX = index(WORDS);
const LONGEST = 3; // longest name in words ("rose gold", "multi colour", "הדפס זברה")

type Tone = { entry: Entry; shade?: Shade };
type Trim = { word: Word; colors: Tone[]; pattern?: Pattern };
type Parsed = {
  /** Main colours ("White" in "white with blue stripes"). */
  colors: Tone[];
  pattern?: Pattern;
  /** Colours of the pattern when there's also a main colour ("blue" above). */
  patternColors: Tone[];
  styles: Word[];
  materials: Word[];
  finishes: Word[];
  features: Word[];
  trims: Trim[];
};

const HEBREW = /[֐-׿]/;
const FINAL: Record<string, string> = { כ: "ך", מ: "ם", נ: "ן", פ: "ף", צ: "ץ" };

/** "שחורה", "לבנים", "כחולות" → "שחור", "לבן", "כחול". */
function hebrewStem(tok: string): string[] {
  const out: string[] = [];
  for (const suffix of ["ים", "ות", "ה"]) {
    if (tok.length > suffix.length + 1 && tok.endsWith(suffix)) {
      const stem = tok.slice(0, -suffix.length);
      out.push(stem.slice(0, -1) + (FINAL[stem.slice(-1)] ?? stem.slice(-1)));
    }
  }
  return out;
}

/** Reads a typed colour into its parts, or null when any word isn't understood. */
function parse(raw: string): Parsed | null {
  const tokens = normalizeName(raw)
    .replace(/\s*[/,+&|]\s*/g, " & ")
    .split(" ")
    // A geresh can't start a word ("בז ׳שחור" is "בז׳ שחור" typed with a stray space).
    .map((t) => t.replace(/^[׳״]+/, ""))
    .filter(Boolean);
  if (!tokens.length) return null;
  const p: Parsed = { colors: [], patternColors: [], styles: [], materials: [], finishes: [], features: [], trims: [] };
  // Where new colours go: the main ones, the pattern's, or the last trim's.
  let target: Tone[] = p.colors;
  let lastTone: Tone | undefined;
  let pendingShade: Shade | undefined;
  // Colours typed after "with", in case a pattern or trim word follows ("black with white dots").
  let withMark: { list: Tone[]; at: number } | undefined;
  let trimPattern: Pattern | undefined;
  let bad = false;

  const phrase = <T,>(idx: Map<string, T>, i: number, first = tokens[i]): [T, number] | null => {
    for (let n = Math.min(LONGEST, tokens.length - i); n >= 1; n--) {
      const hit = idx.get([first, ...tokens.slice(i + 1, i + n)].join(" "));
      if (hit) return [hit, n];
    }
    return null;
  };
  // Colours typed since "with" move to the pattern or trim that follows them.
  const sinceWith = (): Tone[] => (withMark ? withMark.list.splice(withMark.at) : []);
  const addColor = (entry: Entry) => {
    lastTone = { entry, shade: pendingShade };
    pendingShade = undefined;
    target.push(lastTone);
  };
  const addPattern = (pat: Pattern, latin: boolean) => {
    const trim = p.trims[p.trims.length - 1];
    if (trim && target === trim.colors && !trim.pattern) { trim.pattern = pat; return; }
    if (p.pattern && p.pattern !== pat) { bad = true; return; }
    p.pattern = pat;
    const moved = latin ? sinceWith() : [];
    p.patternColors.push(...moved);
    target = p.patternColors;
    withMark = undefined;
  };
  const addWord = (w: Word, latin: boolean) => {
    switch (w.kind) {
      case "material": if (!p.materials.includes(w)) p.materials.push(w); break;
      case "finish": if (!p.finishes.includes(w)) p.finishes.push(w); break;
      case "feature": if (!p.features.includes(w)) p.features.push(w); break;
      case "style": if (!p.styles.includes(w)) p.styles.push(w); break;
      case "trim": {
        // English names the colour first ("with red collar"), Hebrew after ("צווארון אדום").
        const colors = latin ? sinceWith() : [];
        p.trims.push({ word: w, colors, pattern: latin ? trimPattern : undefined });
        trimPattern = undefined;
        target = latin ? p.colors : p.trims[p.trims.length - 1].colors;
        withMark = undefined;
        break;
      }
    }
  };
  const take = (i: number, first?: string): number => {
    const latin = !HEBREW.test(first ?? tokens[i]);
    const c = phrase(COLOR_INDEX, i, first);
    if (c) { addColor(c[0]); return c[1]; }
    const pt = phrase(PATTERN_INDEX, i, first);
    if (pt) {
      // English describes a trim's pattern before it: "with checkered ribbon".
      const next = latin ? WORD_INDEX.get(tokens[i + pt[1]] ?? "") : undefined;
      if (next?.kind === "trim") trimPattern = pt[0];
      else addPattern(pt[0], latin);
      return pt[1];
    }
    const w = phrase(WORD_INDEX, i, first);
    if (w) { addWord(w[0], latin); return w[1]; }
    for (const stem of hebrewStem(first ?? tokens[i])) {
      const e = COLOR_INDEX.get(stem);
      if (e) { addColor(e); return 1; }
    }
    return 0;
  };

  for (let i = 0; i < tokens.length && !bad;) {
    const tok = tokens[i];
    const n = take(i);
    if (n) { i += n; continue; }
    const shade = SHADE_WORDS[tok];
    if (shade) {
      // English puts the shade first ("light pink"), Hebrew after ("ורוד בהיר").
      if (!HEBREW.test(tok)) pendingShade = shade;
      else if (lastTone && !lastTone.shade) lastTone.shade = shade;
      else return null;
      i++; continue;
    }
    if (tok === "with" || tok === "עם") { withMark = { list: target, at: target.length }; i++; continue; }
    if (JOINERS.has(tok) || FILLERS.has(tok)) { i++; continue; }
    // Hebrew "and"/"in"/"with" attached to the word: "ושחור", "בפסים", "ובצבע".
    if (/^[וב]/.test(tok) && tok.length > 1) {
      const rest = tok.slice(1);
      const m = take(i, rest);
      if (m) { i += m; continue; }
      if (FILLERS.has(rest)) { i++; continue; }
    }
    return null;
  }
  if (bad || pendingShade) return null;
  if (p.styles.length && !p.pattern) return null;
  if (!p.colors.length && !p.patternColors.length && !p.pattern && !p.materials.length && !p.trims.length) return null;
  // "Stripes, red" and "red stripes" are the same thing: with no main colour, the pattern's colours lead.
  if (!p.colors.length) { p.colors = p.patternColors; p.patternColors = []; }
  return p;
}

function toneName(t: Tone, lang: Lang) {
  const name = t.entry[lang];
  if (!t.shade) return name;
  const s = SHADE_TEXT[t.shade];
  return lang === "he" ? `${name} ${s.he}` : `${s.en} ${name}`;
}
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const words = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();

function joinNames(names: string[], lang: Lang) {
  if (names.length <= 1) return names[0] ?? "";
  const head = names.slice(0, -1).join(", ");
  const last = names[names.length - 1];
  return lang === "he" ? `${head} ו${last}` : `${head} and ${last}`;
}
const colorList = (tones: Tone[], lang: Lang) => joinNames(tones.map((t) => toneName(t, lang)), lang);
const wordList = (ws: Word[], lang: Lang) => ws.map((w) => w[lang]).join(" ");
const styleList = (ws: Word[], lang: Lang) =>
  [...ws].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((w) => w[lang]).join(" ");

function renderEn(p: Parsed) {
  const colors = colorList(p.colors, "en");
  const finish = wordList(p.finishes, "en");
  const material = wordList(p.materials, "en");
  let core: string;
  if (p.pattern) {
    const styles = styleList(p.styles, "en");
    if (p.patternColors.length) core = words(finish, colors, material, "with", styles, colorList(p.patternColors, "en"), p.pattern.enWith);
    else if (!colors && !finish && !material && !styles) core = p.pattern.en;
    else core = words(finish, styles, colors, material, p.pattern.enWith);
  } else core = words(finish, colors, material);
  const extras = [
    ...p.features.map((f) => f.en),
    ...p.trims.map((t) => words(colorList(t.colors, "en"), t.pattern?.adj, t.word.en)),
  ];
  const tail = joinNames(extras, "en");
  const out = core ? words(core, tail && "with", tail) : tail;
  return upper(out.toLowerCase());
}

function renderHe(p: Parsed) {
  const colors = colorList(p.colors, "he");
  const after = words(wordList(p.materials, "he"), wordList(p.finishes, "he"));
  let core: string;
  if (p.pattern) {
    const pattern = words(p.pattern.he, styleList(p.styles, "he"));
    core = p.patternColors.length
      ? words(colors, after, "עם", pattern, colorList(p.patternColors, "he"))
      : words(pattern, colors, after);
  } else core = words(colors, after);
  const features = p.features.length ? words("עם", joinNames(p.features.map((f) => f.he), "he")) : "";
  const trims = p.trims.map((t) => words(t.word.he, t.pattern?.he, colorList(t.colors, "he")));
  return words(core, features, ...trims);
}

const render = (p: Parsed, lang: Lang) => (lang === "he" ? renderHe(p) : renderEn(p));

/**
 * A typed colour in the given language. A name already in that language is
 * shown as typed (the owner's own wording); one in the other language is
 * translated when every word in it is understood, and otherwise left as typed.
 */
export function colorName(color: string | null | undefined, lang?: Lang): string {
  if (!color) return "";
  if (!lang) return color;
  const typed = color.trim();
  const typedLang: Lang = HEBREW.test(typed) ? "he" : "en";
  if (typedLang === lang) return lang === "en" ? upper(typed) : typed;
  const p = parse(typed);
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
  const tones = (ts: Tone[]) => ts.map((c) => `${normalizeName(c.entry.en)}${c.shade ? `:${c.shade}` : ""}`).join("+");
  const keys = (ws: Word[]) => ws.map((w) => w.key).sort().join("+");
  const trims = p.trims.map((t) => `${t.word.key}=${t.pattern?.key ?? ""}:${tones(t.colors)}`).join(";");
  return `@${p.pattern?.key ?? ""}|${tones(p.colors)}|${tones(p.patternColors)}|${keys(p.styles)}|${keys([...p.materials, ...p.finishes, ...p.features])}|${trims}`;
}

/**
 * Text to search a colour or size by, in both languages ("black" finds
 * "שחור"). Hebrew gender/number forms are included both ways, so "שחורה"
 * finds a stored "שחור" and "שחור" finds a stored custom "שחורה" (BIN-17).
 */
export function searchableName(value: string | null | undefined) {
  if (!value) return "";
  const p = parse(value);
  const s = SIZE_INDEX.get(normalizeName(value));
  const extra = p ? [render(p, "en"), render(p, "he")] : s ? [s.en, s.he] : [];
  const base = [value, ...extra].join(" ");
  const forms = new Set<string>();
  for (const tok of normalizeName(base).split(" ")) {
    if (!HEBREW.test(tok)) continue;
    forms.add(tok);
    for (const stem of hebrewStem(tok)) forms.add(stem);
    const regular = tok.replace(/[ךםןףץ]$/, (c) => ({ "ך": "כ", "ם": "מ", "ן": "נ", "ף": "פ", "ץ": "צ" })[c] ?? c);
    forms.add(`${tok}ה`);
    forms.add(`${regular}ים`);
    forms.add(`${regular}ות`);
  }
  return `${base} ${[...forms].join(" ")}`.toLowerCase();
}

/** The built-in colour and pattern names in one language, e.g. for input suggestions. */
export function knownColors(lang: Lang) {
  return [...COLORS.map((c) => c[lang]), ...PATTERNS.map((p) => p[lang])].sort((a, b) => a.localeCompare(b, lang));
}
