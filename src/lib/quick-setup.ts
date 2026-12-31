/** Draft model + paste parser for Quick setup (many products at once). */
import { normalizeIdentity } from "@/lib/normalize";

export const STANDARD_SIZES = ["XS", "S", "M", "L", "XL"];

export type DraftColor = {
  key: string; color: string; photo: string | null; qty: Record<string, string>;
  /** Maker barcodes adopted per size; saved as that variation's SKU. */
  codes?: Record<string, string>;
  /** A scanned code waiting for its size to be picked. */
  pendingCode?: string | null;
};
/** An existing product in the batch: name/price locked, current colors greyed. */
export type ExistingInfo = {
  image_path: string | null;
  colors: { color: string; sizes: { size: string; quantity: number }[] }[];
};
export type DraftProduct = {
  key: string; name: string; price: string; cost: string; category: string; photo: string | null;
  /** Name in the other language (REQ-1), optional, saved manually. */
  altName?: string;
  /**
   * Picked stores for this card (REQ-2), persisted in the draft.
   * The active store is always included even when absent here.
   * qty "" inherits the card quantities per variation.
   */
  storePicks?: Record<string, { on: boolean; qty: string }>;
  existing?: ExistingInfo;
  /** Size options offered on this card (standard + any custom ones). */
  sizes: string[];
  colors: DraftColor[];
  /** Last save problem for this product, shown on the card. */
  error?: string;
  /**
   * Stable client row ids per store+variation
   * ("storeId|color|size" identity key; older drafts used "color|size"
   * for the active store), minted before a save and kept in the draft
   * so a retry after a lost response replays as already-saved (F-14).
   */
  saveIds?: Record<string, string>;
};

export const newKey = () => Math.random().toString(36).slice(2, 10);
export const emptyColor = (qty: Record<string, string> = {}): DraftColor => ({ key: newKey(), color: "", photo: null, qty });
export const emptyProduct = (): DraftProduct => ({
  key: newKey(), name: "", price: "", cost: "", category: "", photo: null, sizes: [...STANDARD_SIZES], colors: [emptyColor()],
});

const norm = (s: string) => normalizeIdentity(s);
export const colorPieces = (c: DraftColor) => Object.entries(c.qty).filter(([, q]) => q !== undefined);
export const colorUnits = (c: DraftColor) => colorPieces(c).reduce((n, [, q]) => n + (parseInt(q || "0", 10) || 0), 0);

/**
 * Same color + size twice in one card (BIN-06), by identity normalization
 * (geresh/double-space/NBSP variants count as the same color). Labels are
 * for the inline warning; saving merges them server-side either way.
 */
export function duplicateVariations(p: DraftProduct): string[] {
  const seen = new Map<string, string>();
  const dupes: string[] = [];
  for (const c of p.colors) {
    for (const [size] of colorPieces(c)) {
      const key = `${norm(c.color)}|${norm(size)}`;
      const label = [c.color.trim(), size].filter(Boolean).join(" ");
      if (seen.has(key)) { if (!dupes.includes(label)) dupes.push(label); }
      else seen.set(key, label);
    }
  }
  return dupes;
}

/**
 * Merge repeated color blocks in a card into one: quantities add up per
 * size, photos/codes keep the first set. Returns null when two blocks
 * carry different maker barcodes for the same size — merging would drop
 * a code silently, so the person decides instead.
 */
export function mergeDuplicateColors(p: DraftProduct): DraftProduct | null {
  const byColor = new Map<string, DraftColor>();
  const colors: DraftColor[] = [];
  for (const c of p.colors) {
    const key = norm(c.color);
    const target = byColor.get(key);
    if (!target) {
      const copy: DraftColor = { ...c, qty: { ...c.qty }, codes: { ...(c.codes ?? {}) } };
      byColor.set(key, copy);
      colors.push(copy);
      continue;
    }
    if (!target.photo && c.photo) target.photo = c.photo;
    if (!target.pendingCode && c.pendingCode) target.pendingCode = c.pendingCode;
    else if (target.pendingCode && c.pendingCode && target.pendingCode !== c.pendingCode) return null;
    for (const [size, q] of Object.entries(c.qty)) {
      const existingSize = Object.keys(target.qty).find((x) => norm(x) === norm(size)) ?? size;
      target.qty[existingSize] = String(
        (parseInt(target.qty[existingSize] || "0", 10) || 0) + (parseInt(q || "0", 10) || 0));
      const code = c.codes?.[size];
      if (code) {
        const kept = target.codes?.[existingSize];
        if (kept && kept.toLowerCase() !== code.toLowerCase()) return null;
        target.codes = { ...(target.codes ?? {}), [existingSize]: code };
      }
    }
  }
  return { ...p, colors, error: undefined };
}

export type ParsedLine = {
  line: number; raw: string; name: string; color: string; price: string;
  sizes: { size: string; qty: string }[]; warnings: ("noName" | "noPrice" | "noSizes" | "priceDiff")[];
};

/**
 * One product color per line: name, color, price, sizes. Separated by commas,
 * tabs (pasted from a spreadsheet) or semicolons. Sizes: "S2 M3 L1", "S:2",
 * "36x2"; a lone number means one size with that quantity.
 */
export function parsePaste(text: string): ParsedLine[] {
  const lines = text.split(/\r?\n/).map((raw, i) => ({ raw: raw.trim(), i })).filter((l) => l.raw).map(({ raw, i }) => {
    const sep = raw.includes("\t") ? "\t" : raw.includes(";") && !raw.includes(",") ? ";" : ",";
    const fields = raw.split(sep).map((x) => x.trim());
    // Comma decimal price in a comma-separated line ("Polly, White, 12,50,
    // S1 M2"): a two-digit field after a whole price, followed by size
    // tokens, is the decimal part — not a quantity (BIN-07). A lone
    // two-digit field stays a one-size quantity, as before.
    if (sep === "," && /^\d+$/.test(fields[2] ?? "") && /^\d{2}$/.test(fields[3] ?? "")
      && fields.slice(4).some((f) => /[A-Za-z\u0590-\u05FF]/.test(f))) {
      fields.splice(2, 2, `${fields[2]}.${fields[3]}`);
    }
    const [name = "", color = "", priceRaw = "", ...rest] = fields;
    const price = priceRaw.replace(/[₪\s]/g, "").replace(/^(\d+),(\d{1,2})$/, "$1.$2");
    const sizes: { size: string; qty: string }[] = [];
    for (const tok of rest.join(" ").split(/\s+/).filter(Boolean)) {
      const m = tok.match(/^(.+?)[:x×=-]?(\d+)$/i);
      if (/^\d+$/.test(tok)) sizes.push({ size: "One size", qty: tok });
      else if (m) sizes.push({ size: m[1].toUpperCase(), qty: m[2] });
      else sizes.push({ size: tok.toUpperCase(), qty: "1" });
    }
    const warnings: ParsedLine["warnings"] = [];
    if (!name) warnings.push("noName");
    if (!price || Number.isNaN(Number(price))) warnings.push("noPrice");
    if (!sizes.length) warnings.push("noSizes");
    return { line: i + 1, raw, name, color, price: Number.isNaN(Number(price)) ? "" : price, sizes, warnings };
  });
  // Merging keeps the first price for a product (BIN-28): flag later lines
  // for the same product that carry a different price, before they merge.
  const firstPrice = new Map<string, string>();
  for (const l of lines) {
    if (!l.name || !l.price) continue;
    const key = norm(l.name);
    const first = firstPrice.get(key);
    if (first === undefined) firstPrice.set(key, l.price);
    else if (Number(first) !== Number(l.price)) l.warnings.push("priceDiff");
  }
  return lines;
}

/** Merge pasted lines into the cards: same product name joins its card, same color joins its block. */
export function mergeParsed(draft: DraftProduct[], lines: ParsedLine[]): DraftProduct[] {
  const next = draft.filter((p) => p.name.trim() || p.colors.some((c) => c.color.trim() || colorPieces(c).length)).map((p) => ({ ...p, sizes: [...p.sizes], colors: p.colors.map((c) => ({ ...c, qty: { ...c.qty } })) }));
  for (const l of lines) {
    if (!l.name) continue;
    let p = next.find((x) => norm(x.name) === norm(l.name));
    if (!p) { p = { ...emptyProduct(), name: l.name, colors: [] }; next.push(p); }
    if (!p.price && l.price) p.price = l.price;
    let c = p.colors.find((x) => norm(x.color) === norm(l.color));
    if (!c) { c = emptyColor(); c.color = l.color; p.colors.push(c); }
    for (const s of l.sizes) {
      if (!p.sizes.some((x) => norm(x) === norm(s.size))) p.sizes = [...p.sizes, s.size];
      const sizeName = p.sizes.find((x) => norm(x) === norm(s.size))!;
      c.qty = { ...c.qty, [sizeName]: String((parseInt(c.qty[sizeName] || "0", 10) || 0) + (parseInt(s.qty, 10) || 0)) };
    }
  }
  return next.length ? next : [emptyProduct()];
}
