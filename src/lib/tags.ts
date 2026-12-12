import type { Lang } from "@/i18n/settings";
import { colorName, normalizeName, searchableName } from "@/lib/color-names";

/**
 * Item tags and categories for stores of unique pieces.
 *
 * Built-in tags are stored by their English name ("Gold", "Ring size 54")
 * and shown in the app's language; tags the owner types are stored and shown
 * as typed (colours among them are still translated, as everywhere else).
 */
export const STORE_TYPES = ["catalog", "jewelry", "vintage", "pieces"] as const;
export type StoreType = (typeof STORE_TYPES)[number];
export const isPiecesStore = (t: StoreType | null | undefined) => !!t && t !== "catalog";

type Name = { en: string; he: string };
/** A built-in tag. `short` is the chip text inside its group ("54" under "Ring size"). */
export type TagDef = Name & { short?: Name };
export type TagGroup = Name & { key: string; tags: TagDef[] };

const n = (en: string, he: string): Name => ({ en, he });
const sized = (prefix: Name, values: string[]): TagDef[] =>
  values.map((v) => ({ en: `${prefix.en} ${v}`, he: `${prefix.he} ${v}`, short: n(v, v) }));

const COLOR_TAGS: TagDef[] = [
  n("Black", "שחור"), n("White", "לבן"), n("Grey", "אפור"), n("Beige", "בז׳"), n("Brown", "חום"),
  n("Red", "אדום"), n("Pink", "ורוד"), n("Orange", "כתום"), n("Yellow", "צהוב"), n("Green", "ירוק"),
  n("Blue", "כחול"), n("Navy", "נייבי"), n("Purple", "סגול"), n("Gold", "זהב"), n("Silver", "כסוף"), n("Multicolour", "צבעוני"),
];

const GROUPS: Record<StoreType, TagGroup[]> = {
  jewelry: [
    { key: "metal", ...n("Metal", "מתכת"), tags: [
      n("Gold", "זהב"), n("Yellow gold", "זהב צהוב"), n("White gold", "זהב לבן"), n("Rose gold", "זהב אדום"),
      n("Gold plated", "ציפוי זהב"), n("Gold filled", "גולד פילד"), n("Silver", "כסף"), n("Sterling silver 925", "כסף 925"),
      n("Silver plated", "ציפוי כסף"), n("Stainless steel", "נירוסטה"), n("Titanium", "טיטניום"), n("Platinum", "פלטינה"),
      n("Brass", "פליז"), n("Copper", "נחושת"),
    ] },
    { key: "karat", ...n("Karat", "קראט"), tags: ["9K", "14K", "18K", "22K", "24K"].map((k) => n(k, k)) },
    { key: "stone", ...n("Stone", "אבן"), tags: [
      n("Diamond", "יהלום"), n("Zirconia", "זירקון"), n("Pearl", "פנינה"), n("Emerald", "אמרלד"), n("Ruby", "רובי"),
      n("Sapphire", "ספיר"), n("Amethyst", "אמטיסט"), n("Opal", "אופל"), n("Turquoise", "טורקיז"), n("Moonstone", "אבן ירח"),
      n("Onyx", "אוניקס"), n("Garnet", "גרנט"), n("Topaz", "טופז"), n("Citrine", "סיטרין"), n("Aquamarine", "אקוומרין"),
      n("Quartz", "קוורץ"), n("Rose quartz", "רוז קוורץ"), n("Jade", "ג׳ייד"), n("Lapis lazuli", "לאפיס לזולי"),
      n("Tiger's eye", "עין הנמר"), n("Mother of pearl", "אם הפנינה"), n("Crystal", "קריסטל"), n("No stone", "בלי אבן"),
    ] },
    { key: "ringSize", ...n("Ring size", "מידת טבעת"), tags: [
      ...sized(n("Ring size", "מידת טבעת"), ["46", "48", "50", "52", "54", "56", "58", "60", "62"]),
      { ...n("Adjustable", "מתכוונן"), short: n("Adjustable", "מתכוונן") },
    ] },
    { key: "length", ...n("Length", "אורך"), tags: sized(n("Length", "אורך"), ["16 cm", "18 cm", "40 cm", "45 cm", "50 cm", "55 cm", "60 cm"]) },
    { key: "style", ...n("Style", "סגנון"), tags: [
      n("Minimal", "מינימליסטי"), n("Dainty", "עדין"), n("Statement", "בולט"), n("Chunky", "עבה"), n("Classic", "קלאסי"),
      n("Vintage", "וינטג׳"), n("Boho", "בוהו"), n("Layering", "לשכבות"), n("Engraved", "חריטה"), n("Handmade", "עבודת יד"),
    ] },
  ],
  vintage: [
    { key: "size", ...n("Size", "מידה"), tags: [
      ...sized(n("Size", "מידה"), ["XXS", "XS", "S", "M", "L", "XL", "XXL"]),
      { ...n("One size", "מידה אחת"), short: n("One size", "מידה אחת") },
    ] },
    { key: "era", ...n("Era", "תקופה"), tags: [
      n("50s", "שנות ה-50"), n("60s", "שנות ה-60"), n("70s", "שנות ה-70"), n("80s", "שנות ה-80"),
      n("90s", "שנות ה-90"), n("Y2K", "Y2K"), n("2010s", "שנות ה-2010"),
    ] },
    { key: "material", ...n("Material", "בד"), tags: [
      n("Denim", "ג׳ינס"), n("Leather", "עור"), n("Suede", "זמש"), n("Wool", "צמר"), n("Cashmere", "קשמיר"),
      n("Silk", "משי"), n("Cotton", "כותנה"), n("Linen", "פשתן"), n("Corduroy", "קורדרוי"), n("Velvet", "קטיפה"),
      n("Knit", "סריג"), n("Polyester", "פוליאסטר"),
    ] },
    { key: "condition", ...n("Condition", "מצב"), tags: [
      n("New with tags", "חדש עם תווית"), n("Like new", "כמו חדש"), n("Very good", "מצב טוב מאוד"),
      n("Good", "מצב טוב"), n("Signs of wear", "סימני שימוש"),
    ] },
    { key: "color", ...n("Colour", "צבע"), tags: COLOR_TAGS },
    { key: "style", ...n("Style", "סגנון"), tags: [
      n("Streetwear", "סטריט"), n("Sporty", "ספורטיבי"), n("Workwear", "וורקוור"), n("Retro", "רטרו"), n("Boho", "בוהו"),
      n("Designer", "מעצבים"), n("Oversized", "אוברסייז"), n("Cropped", "קרופ"),
    ] },
    { key: "brand", ...n("Brand", "מותג"), tags: [] },
  ],
  pieces: [
    { key: "material", ...n("Material", "חומר"), tags: [
      n("Wood", "עץ"), n("Metal", "מתכת"), n("Glass", "זכוכית"), n("Ceramic", "קרמיקה"), n("Leather", "עור"),
      n("Fabric", "בד"), n("Paper", "נייר"), n("Plastic", "פלסטיק"),
    ] },
    { key: "condition", ...n("Condition", "מצב"), tags: [
      n("New", "חדש"), n("Like new", "כמו חדש"), n("Good", "מצב טוב"), n("Signs of wear", "סימני שימוש"),
    ] },
    { key: "color", ...n("Colour", "צבע"), tags: COLOR_TAGS },
    { key: "style", ...n("Style", "סגנון"), tags: [
      n("Vintage", "וינטג׳"), n("Handmade", "עבודת יד"), n("Retro", "רטרו"), n("Modern", "מודרני"), n("Rare", "נדיר"),
    ] },
  ],
  catalog: [
    { key: "label", ...n("Labels", "תוויות"), tags: [
      n("New", "חדש"), n("Bestseller", "רב מכר"), n("Sale", "מבצע"), n("Limited", "מהדורה מוגבלת"), n("Last pieces", "אחרונים"),
    ] },
  ],
};

/** A category, with one piece's name for automatic titles ("Ring #12"). */
type Category = Name & { one: Name };
const c = (en: string, he: string, oneEn: string, oneHe: string): Category => ({ en, he, one: n(oneEn, oneHe) });

const CATEGORIES: Record<StoreType, Category[]> = {
  jewelry: [
    c("Rings", "טבעות", "Ring", "טבעת"), c("Necklaces", "שרשראות", "Necklace", "שרשרת"), c("Pendants", "תליונים", "Pendant", "תליון"),
    c("Bracelets", "צמידים", "Bracelet", "צמיד"), c("Earrings", "עגילים", "Earrings", "עגילים"), c("Anklets", "צמידי רגל", "Anklet", "צמיד רגל"),
    c("Brooches", "סיכות", "Brooch", "סיכה"), c("Sets", "סטים", "Set", "סט"), c("Watches", "שעונים", "Watch", "שעון"),
    c("Hair accessories", "אביזרי שיער", "Hair accessory", "אביזר שיער"),
  ],
  vintage: [
    c("Tops", "חולצות", "Top", "חולצה"), c("Shirts", "חולצות מכופתרות", "Shirt", "חולצה מכופתרת"), c("T-shirts", "טישרטים", "T-shirt", "טישרט"),
    c("Sweaters", "סוודרים", "Sweater", "סוודר"), c("Jackets", "ז׳קטים", "Jacket", "ז׳קט"), c("Coats", "מעילים", "Coat", "מעיל"),
    c("Dresses", "שמלות", "Dress", "שמלה"), c("Skirts", "חצאיות", "Skirt", "חצאית"), c("Pants", "מכנסיים", "Pants", "מכנסיים"),
    c("Jeans", "ג׳ינסים", "Jeans", "ג׳ינס"), c("Shorts", "מכנסיים קצרים", "Shorts", "מכנסיים קצרים"), c("Shoes", "נעליים", "Shoes", "נעליים"),
    c("Bags", "תיקים", "Bag", "תיק"), c("Accessories", "אקססוריז", "Accessory", "אקססורי"),
  ],
  pieces: [
    c("Home", "בית", "Home item", "פריט לבית"), c("Art", "אמנות", "Artwork", "יצירה"), c("Accessories", "אקססוריז", "Accessory", "אקססורי"),
    c("Books", "ספרים", "Book", "ספר"), c("Toys", "צעצועים", "Toy", "צעצוע"), c("Other", "אחר", "Item", "פריט"),
  ],
  catalog: [],
};

export function tagGroups(type: StoreType): TagGroup[] {
  return GROUPS[type] ?? [];
}
export function categoryOptions(type: StoreType): Category[] {
  return CATEGORIES[type] ?? [];
}

// Every built-in tag and category, findable by its English or Hebrew name.
const TAG_INDEX = new Map<string, TagDef>();
const GROUP_OF = new Map<string, string>();
for (const groups of Object.values(GROUPS)) {
  for (const g of groups) {
    for (const t of g.tags) {
      for (const s of [t.en, t.he]) {
        if (!TAG_INDEX.has(normalizeName(s))) TAG_INDEX.set(normalizeName(s), t);
      }
      if (!GROUP_OF.has(normalizeName(t.en))) GROUP_OF.set(normalizeName(t.en), g.key);
    }
  }
}
const CATEGORY_INDEX = new Map<string, Category>();
for (const list of Object.values(CATEGORIES)) {
  for (const c of list) for (const s of [c.en, c.he]) CATEGORY_INDEX.set(normalizeName(s), c);
}

/** Same key for the same tag in either language ("Gold" = "זהב"); custom tags key on their text. */
export function tagKey(tag: string) {
  const def = TAG_INDEX.get(normalizeName(tag));
  return def ? normalizeName(def.en) : normalizeName(tag);
}

/** A tag in the app's language. */
export function tagLabel(tag: string, lang: Lang) {
  const def = TAG_INDEX.get(normalizeName(tag));
  return def ? def[lang] : colorName(tag, lang);
}

/** Chip text inside a group ("54" under "Ring size"). */
export function tagChipLabel(def: TagDef, lang: Lang) {
  return (def.short ?? def)[lang];
}

/** Short tag text for tight spots: "M" for "Size M", "54" for "Ring size 54". */
export function shortTagLabel(tag: string, lang: Lang) {
  const def = TAG_INDEX.get(normalizeName(tag));
  return def ? (def.short ?? def)[lang] : colorName(tag, lang);
}

/** The built-in group a stored tag belongs to, if any. */
export function tagGroupOf(tag: string) {
  const def = TAG_INDEX.get(normalizeName(tag));
  return def ? GROUP_OF.get(normalizeName(def.en)) ?? null : null;
}

/** How a tag is saved: built-in tags by their English name, others as typed (trimmed). */
export function storedTag(tag: string) {
  const def = TAG_INDEX.get(normalizeName(tag));
  return def ? def.en : tag.trim().replace(/\s+/g, " ").slice(0, 40);
}

export function hasTag(tags: readonly string[], tag: string) {
  const k = tagKey(tag);
  return tags.some((t) => tagKey(t) === k);
}

/** Adds the tag, or removes it when it's already there. */
export function toggleTag(tags: readonly string[], tag: string): string[] {
  const k = tagKey(tag);
  return hasTag(tags, tag) ? tags.filter((t) => tagKey(t) !== k) : [...tags, storedTag(tag)];
}

/** A category in the app's language (built-in ones translate; others as typed). */
export function categoryLabel(category: string | null | undefined, lang: Lang) {
  if (!category) return "";
  return CATEGORY_INDEX.get(normalizeName(category))?.[lang] ?? category;
}
export function storedCategory(category: string) {
  return CATEGORY_INDEX.get(normalizeName(category))?.en ?? category.trim();
}
export function categoryKey(category: string | null | undefined) {
  if (!category) return "";
  return normalizeName(CATEGORY_INDEX.get(normalizeName(category))?.en ?? category);
}

/** Text to search tags by, in both languages ("gold" finds "זהב"). */
export function searchableTags(tags: readonly string[] | null | undefined) {
  if (!tags?.length) return "";
  return tags.map((t) => {
    const def = TAG_INDEX.get(normalizeName(t));
    return def ? `${def.en} ${def.he}` : searchableName(t);
  }).join(" ").toLowerCase();
}
export function searchableCategory(category: string | null | undefined) {
  if (!category) return "";
  const c = CATEGORY_INDEX.get(normalizeName(category));
  return (c ? `${c.en} ${c.he}` : category).toLowerCase();
}

/** One piece of a category, for automatic titles: "Rings" → "Ring", anything else as typed. */
export function pieceWord(category: string | null | undefined, lang: Lang) {
  if (!category?.trim()) return lang === "he" ? "פריט" : "Item";
  return CATEGORY_INDEX.get(normalizeName(category))?.one[lang] ?? category.trim();
}

/** Loose text for finding a tag: case, spacing and Hebrew punctuation don't matter. */
export function normalizeTagSearch(s: string) {
  return normalizeName(s).replace(/[׳״'"]/g, "");
}
