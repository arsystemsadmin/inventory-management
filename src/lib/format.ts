import type { StockStatus } from "./types";
import type { Lang } from "@/i18n/settings";
import { colorName, sizeName } from "./color-names";

// Israeli shekels. Amounts are stored as integer agorot (1/100 shekel).
const money = new Intl.NumberFormat("en-IL", { style: "currency", currency: "ILS", currencyDisplay: "narrowSymbol" });

export function formatMoney(cents: number | null | undefined) {
  return money.format((cents ?? 0) / 100);
}

/**
 * "12.50" / "12,50" / "₪1,250.50" / "1.250,50" -> agorot. Returns NaN for junk.
 *
 * A comma is a decimal separator the way Hebrew/European keyboards type it
 * (BIN-07: "12,50" is ₪12.50, never ₪1,250). Thousand separators stay
 * unambiguous: a separator followed by exactly three digits (and nothing
 * else) groups thousands ("1,250" / "1.250" = ₪1,250), one or two digits
 * after it is the fraction. When both separators appear, the last one is
 * the decimal separator and the other must group thousands in threes.
 */
export function parseMoneyToCents(input: string): number {
  let s = input.trim().replace(/[₪$]/g, "").replace(/٫/g, ".").replace(/٬/g, ",").trim();
  // Space-grouped thousands ("1 250,50"); any other internal space is junk.
  if (/\s/.test(s)) {
    if (!/^\d{1,3}(\s\d{3})+([.,]\d{0,2})?$/.test(s)) return NaN;
    s = s.replace(/\s/g, "");
  }
  if (!/^\d[\d.,]*$/.test(s)) return NaN;

  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  let whole = s;
  let frac = "";
  if (lastDot >= 0 && lastComma >= 0) {
    // Both present: the last separator is decimal, the other groups thousands.
    const decAt = Math.max(lastDot, lastComma);
    const thou = s[decAt] === "." ? "," : ".";
    whole = s.slice(0, decAt);
    frac = s.slice(decAt + 1);
    if (frac.length > 2) return NaN;
    const groups = whole.split(thou);
    if (groups.some((g) => !/^\d+$/.test(g))) return NaN;
    if (groups.length > 1 && (groups[0].length > 3 || groups.slice(1).some((g) => g.length !== 3))) return NaN;
    whole = groups.join("");
  } else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? "." : ",";
    const parts = s.split(sep);
    if (parts.some((p) => p !== "" && !/^\d+$/.test(p))) return NaN;
    const last = parts[parts.length - 1];
    if (parts.length === 2 && last.length <= 2) {
      // One separator, 0-2 digits after it: the fraction ("12,50", "12.").
      [whole, frac] = parts;
    } else {
      // Thousand groups only: first group 1-3 digits, the rest exactly 3.
      if (parts[0].length > 3 || parts.slice(1).some((g) => g.length !== 3)) return NaN;
      whole = parts.join("");
    }
  }
  if (!/^\d+$/.test(whole)) return NaN;
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

export function centsToInput(cents: number) {
  return (cents / 100).toFixed(2);
}

/** Duration label; Hebrew gets Hebrew units, never Latin "0h 00m" (BIN-26). */
export function formatMinutes(min: number, lang?: string) {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (lang === "he") return `${h} שע׳ ${m.toString().padStart(2, "0")} דק׳`;
  return `${h}h ${m.toString().padStart(2, "0")}m`;
}

export function formatDateTime(iso: string | null | undefined, locale = "en-US") {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(locale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hourCycle: "h23" });
}

export function formatDate(iso: string | null | undefined, locale = "en-US") {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric" });
}

/**
 * Wraps user-entered text (product names, sizes, colors) in Unicode
 * direction isolates, so Hebrew inside English text (or English inside
 * Hebrew) keeps its own direction instead of scrambling the sentence.
 */
export function isolate(text: string | null | undefined): string {
  return text ? `\u2068${text}\u2069` : "";
}

/** "M · Black". With a language, known colours and sizes are shown in it ("M · שחור"). */
export function variantLabel(size?: string | null, color?: string | null, lang?: Lang) {
  return [sizeName(size, lang), colorName(color, lang)].filter(Boolean).map(isolate).join(" · ");
}

export const STOCK_ORDER: Record<StockStatus, number> = { OUT: 0, CRITICAL: 1, LOW: 2, OK: 3 };

export function stockStatus(qty: number, threshold: number): StockStatus {
  if (qty <= 0) return "OUT";
  if (qty <= threshold / 2) return "CRITICAL";
  if (qty <= threshold) return "LOW";
  return "OK";
}

/** Store dates are calendar days stored at UTC midnight; show them without TZ shift. */
export function formatStoreDate(iso: string | null | undefined, locale = "en-US") {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}
export function isoToDateInput(iso: string | null | undefined) {
  return iso ? iso.slice(0, 10) : "";
}
