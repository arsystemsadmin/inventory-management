/**
 * Reading card transaction reports exported from a provider's portal
 * (CSV or Excel), in Hebrew or English. Works out which column is which,
 * and turns each row into { occurred_at, amount_cents, card_last4, external_id }.
 */

export type Cell = string | number | boolean | Date | null;
export type Sheet = Cell[][];

export type Field = "date" | "time" | "amount" | "last4" | "id" | "brand" | "type";
export type Mapping = Partial<Record<Field, number>>;

export interface ImportRow { occurred_at: string; amount_cents: number; card_last4?: string; card_brand?: string; external_id?: string }

/** Simple CSV reader: quotes, "" escapes, and , ; or tab as the separator. */
export function parseCsv(text: string): Sheet {
  const clean = text.replace(/^﻿/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const sep = [",", ";", "\t"].map((s) => [s, firstLine.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: Sheet = [];
  let row: Cell[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell.trim()); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(cell.trim()); cell = "";
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some((c) => c !== "")) rows.push(row);
  return rows;
}

const HINTS: Record<Field, RegExp> = {
  date: /date|תאריך|יום/i,
  time: /time|שעה|hour/i,
  amount: /amount|sum|total|סכום|סה"?כ|סה״כ|לחיוב|charge/i,
  last4: /last ?4|card ?(no|num)|ספרות|כרטיס|card/i,
  id: /trans|deal|ref|id\b|uid|אסמכתא|עסקה|מספר שובר|שובר|voucher|auth/i,
  brand: /brand|type of card|מותג|סוג כרטיס|מנפיק|issuer/i,
  type: /type|סוג עסקה|credit\/debit|חיוב\/זיכוי|kind/i,
};

/** The header row = the first row (of the first 10) with the most recognisable column names. */
export function findHeader(sheet: Sheet): number {
  let best = 0, bestScore = -1;
  sheet.slice(0, 10).forEach((r, i) => {
    const score = r.filter((c) => typeof c === "string" && Object.values(HINTS).some((re) => re.test(c))).length;
    if (score > bestScore) { best = i; bestScore = score; }
  });
  return best;
}

export function guessMapping(header: Cell[]): Mapping {
  const m: Mapping = {};
  const taken = new Set<number>();
  const order: Field[] = ["amount", "date", "time", "last4", "id", "brand", "type"];
  for (const f of order) {
    const i = header.findIndex((c, idx) => !taken.has(idx) && typeof c === "string" && HINTS[f].test(c)
      // "card type" is the brand, not the last digits
      && !(f === "last4" && HINTS.brand.test(c)));
    if (i >= 0) { m[f] = i; taken.add(i); }
  }
  return m;
}

/** "1,234.50", "₪ 120", "120.00-" → agorot (negative for refunds). */
export function parseAmount(v: Cell): number {
  if (typeof v === "number") return Math.round(v * 100);
  if (typeof v !== "string") return NaN;
  let s = v.replace(/[₪$€\s]|ILS|NIS|ש"ח|ש״ח/gi, "");
  let neg = false;
  if (/^\(.*\)$/.test(s) || s.endsWith("-") || s.startsWith("-")) { neg = true; s = s.replace(/[()-]/g, ""); }
  // 1.234,50 (European) vs 1,234.50
  if (/,\d{1,2}$/.test(s) && !/\.\d{1,2}$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) * (neg ? -1 : 1) : NaN;
}

/** Offset (minutes) of a time zone at a moment, e.g. Asia/Jerusalem → 120 or 180. */
function tzOffset(at: Date, timeZone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return (asUtc - at.getTime()) / 60000;
}

/** Wall-clock time in a zone → ISO instant. */
export function zonedIso(y: number, mo: number, d: number, h: number, mi: number, timeZone: string) {
  const guess = new Date(Date.UTC(y, mo - 1, d, h, mi));
  const off = tzOffset(guess, timeZone);
  return new Date(guess.getTime() - off * 60000).toISOString();
}

/** Dates like 09/12/2026, 9.12.26, 2026-12-09, Excel dates; times like 14:05 or inside the date cell. */
export function parseWhen(dateCell: Cell, timeCell: Cell, timeZone: string): string | null {
  let y = 0, mo = 0, d = 0, h = 0, mi = 0;
  const time = (s: string) => {
    const t = s.match(/(\d{1,2}):(\d{2})/);
    if (t) { h = +t[1]; mi = +t[2]; }
  };
  if (dateCell instanceof Date) {
    // Excel cells come back as UTC dates holding the wall-clock values.
    y = dateCell.getUTCFullYear(); mo = dateCell.getUTCMonth() + 1; d = dateCell.getUTCDate();
    h = dateCell.getUTCHours(); mi = dateCell.getUTCMinutes();
  } else if (typeof dateCell === "string") {
    const s = dateCell.trim();
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else if ((m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/))) {
      d = +m[1]; mo = +m[2]; y = +m[3] < 100 ? 2000 + +m[3] : +m[3];
    } else return null;
    time(s.slice(m[0].length));
  } else return null;
  if (timeCell instanceof Date) { h = timeCell.getUTCHours(); mi = timeCell.getUTCMinutes(); }
  else if (typeof timeCell === "number" && timeCell < 1) { const mins = Math.round(timeCell * 1440); h = Math.floor(mins / 60); mi = mins % 60; }
  else if (typeof timeCell === "string") time(timeCell);
  if (!y || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  return zonedIso(y, mo, d, h, mi, timeZone);
}

const REFUND = /refund|credit|return|זיכוי|ביטול|החזר/i;

export function toRows(sheet: Sheet, headerRow: number, m: Mapping, timeZone: string) {
  const rows: ImportRow[] = [];
  let skipped = 0, refunds = 0;
  for (const r of sheet.slice(headerRow + 1)) {
    if (m.amount == null || m.date == null) break;
    const cents = parseAmount(r[m.amount]);
    const when = parseWhen(r[m.date], m.time != null ? r[m.time] : null, timeZone);
    const type = m.type != null ? String(r[m.type] ?? "") : "";
    if (Number.isFinite(cents) && (cents < 0 || (type && REFUND.test(type) && !/חיוב|charge|sale/i.test(type)))) { refunds++; continue; }
    if (!when || !Number.isFinite(cents) || cents <= 0) { skipped++; continue; }
    const cell = (i?: number) => (i == null || r[i] == null ? undefined : String(r[i]).trim() || undefined);
    rows.push({ occurred_at: when, amount_cents: cents, card_last4: cell(m.last4), card_brand: cell(m.brand), external_id: cell(m.id) });
  }
  return { rows, skipped, refunds };
}
