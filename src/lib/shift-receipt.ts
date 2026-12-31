import type { TFunction } from "i18next";
import { formatMinutes, formatMoney } from "@/lib/format";

/** One finished shift as it appears on a work-hours receipt. */
export type ReceiptShift = {
  id: string;
  clock_in: string;
  clock_out: string;
  store: string;
  rate_cents: number;
  minutes: number;
  amount_cents: number;
  note?: string | null;
};

export type ShiftReceiptData = {
  business: string;
  employee: string;
  email?: string | null;
  shifts: ReceiptShift[];
  /** Business timezone; times are shown in the viewer's timezone when missing. */
  timeZone?: string;
};

type T = TFunction;

/** Closed shifts only: an open shift has no end time or final amount yet. */
export function toReceiptShifts<S extends {
  id: string; clock_in: string; clock_out: string | null; store_id: string; hourly_rate_cents_snapshot: number;
  worked_minutes: number; amount_cents: number; note: string | null; is_open: boolean;
}>(shifts: S[], storeName: (id: string) => string): ReceiptShift[] {
  return shifts
    .filter((s) => !s.is_open && s.clock_out)
    .map((s) => ({
      id: s.id, clock_in: s.clock_in, clock_out: s.clock_out!, store: storeName(s.store_id),
      rate_cents: s.hourly_rate_cents_snapshot, minutes: Number(s.worked_minutes),
      amount_cents: Number(s.amount_cents), note: s.note,
    }))
    .sort((a, b) => a.clock_in.localeCompare(b.clock_in));
}

const ymd = (iso: string, timeZone?: string) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(iso));

/** "SH-1A2B3C4D" for one shift, "SH-20261201-20261231" for a period. */
export function receiptNumber(d: ShiftReceiptData) {
  if (d.shifts.length === 1) return `SH-${d.shifts[0].id.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
  const first = ymd(d.shifts[0].clock_in, d.timeZone).replace(/-/g, "");
  const last = ymd(d.shifts[d.shifts.length - 1].clock_in, d.timeZone).replace(/-/g, "");
  return `SH-${first}-${last}`;
}

export function receiptFileName(d: ShiftReceiptData, ext: "png" | "pdf") {
  const first = ymd(d.shifts[0].clock_in, d.timeZone);
  const last = ymd(d.shifts[d.shifts.length - 1].clock_in, d.timeZone);
  return d.shifts.length === 1 || first === last ? `shift-receipt-${first}.${ext}` : `shift-receipt-${first}_${last}.${ext}`;
}

// ---------------------------------------------------------------------------
// Canvas drawing. The receipt is drawn rather than screenshotted, so the image
// and the PDF look the same on every phone, and Hebrew text shapes correctly.
// ---------------------------------------------------------------------------

const WIDTH = 420; // CSS pixels; drawn at SCALE for a sharp image
const SCALE = 3;
const PAD = 24;
const INK = "#111827";
const MUTED = "#6b7280";
const RULE = "#e5e7eb";

type Opts = { t: T; locale: string; dir: "ltr" | "rtl"; issuedAt: Date };

function paint(ctx: CanvasRenderingContext2D, d: ShiftReceiptData, o: Opts, font: string): number {
  const { t, locale, dir } = o;
  const rtl = dir === "rtl";
  const startX = rtl ? WIDTH - PAD : PAD;
  const endX = rtl ? PAD : WIDTH - PAD;
  const inner = WIDTH - PAD * 2;
  let y = PAD;

  ctx.direction = dir;
  ctx.textBaseline = "top";
  const setFont = (size: number, weight = 400) => { ctx.font = `${weight} ${size}px ${font}`; };

  /** Wraps text into lines no wider than max (breaks on spaces, then characters). */
  const wrap = (text: string, max: number) => {
    const fits = (s: string) => ctx.measureText(s).width <= max;
    const out: string[] = [];
    for (const para of text.split("\n")) {
      let line = "";
      for (const word of para.split(" ")) {
        const next = line ? `${line} ${word}` : word;
        if (fits(next)) { line = next; continue; }
        if (line) out.push(line);
        // A single word longer than the line is broken by characters.
        let rest = word;
        while (!fits(rest)) {
          let i = rest.length - 1;
          while (i > 1 && !fits(rest.slice(0, i))) i--;
          out.push(rest.slice(0, i));
          rest = rest.slice(i);
        }
        line = rest;
      }
      out.push(line);
    }
    return out;
  };

  const text = (s: string, x: number, align: CanvasTextAlign, color = INK) => {
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(s, x, y);
  };

  /** Block of wrapped text at the start edge. */
  const para = (s: string, size: number, weight = 400, color = INK, gap = 4, align: "start" | "center" = "start") => {
    setFont(size, weight);
    for (const line of wrap(s, inner)) {
      text(line, align === "center" ? WIDTH / 2 : startX, align === "center" ? "center" : "start", color);
      y += size * 1.3;
    }
    y += gap;
  };

  /** Label at the start edge, value at the end edge; the value drops a line when they don't fit. */
  const pair = (label: string, value: string, size = 13, weight = 400, labelColor = MUTED) => {
    setFont(size, 400);
    const lw = ctx.measureText(label).width;
    setFont(size, weight);
    const vw = ctx.measureText(value).width;
    setFont(size, 400);
    text(label, startX, "start", labelColor);
    if (lw + vw + 16 > inner) {
      y += size * 1.3;
      setFont(size, weight);
      for (const line of wrap(value, inner)) { text(line, endX, "end"); y += size * 1.3; }
    } else {
      setFont(size, weight);
      text(value, endX, "end");
      y += size * 1.3;
    }
    y += 4;
  };

  const rule = (gapBefore = 8, gapAfter = 12) => {
    y += gapBefore;
    ctx.fillStyle = RULE;
    ctx.fillRect(PAD, y, inner, 1);
    y += 1 + gapAfter;
  };

  const tz = d.timeZone;
  const dateFmt = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: tz });
  const timeFmt = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz });
  const dayFmt = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: tz });
  const issuedFmt = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: tz });

  // Background (JPEG inside the PDF has no transparency).
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, WIDTH, 100000);

  para(t("shiftReceipt.title"), 22, 700, INK, 2);
  para(d.shifts.length === 1 ? t("shiftReceipt.subtitleOne") : t("shiftReceipt.subtitleMany", { count: d.shifts.length }), 13, 400, MUTED, 10);
  pair(t("shiftReceipt.number"), receiptNumber(d), 13, 600);
  pair(t("shiftReceipt.issued"), issuedFmt.format(o.issuedAt));
  rule();

  pair(t("shiftReceipt.from"), d.employee, 14, 600);
  if (d.email) pair("", d.email, 12, 400);
  pair(t("shiftReceipt.to"), d.business, 14, 600);
  rule();

  d.shifts.forEach((s, i) => {
    if (i > 0) rule(2, 10);
    para(`${dateFmt.format(new Date(s.clock_in))}${s.store ? ` · ${s.store}` : ""}`, 14, 600, INK, 2);
    const sameDay = ymd(s.clock_in, tz) === ymd(s.clock_out, tz);
    // Overnight shifts name the end day briefly, e.g. "20:00 – 05:00 (15 Nov)".
    const out = sameDay ? timeFmt.format(new Date(s.clock_out)) : `${timeFmt.format(new Date(s.clock_out))} (${dayFmt.format(new Date(s.clock_out))})`;
    pair(t("shiftReceipt.time"), `${timeFmt.format(new Date(s.clock_in))} – ${out}`);
    pair(t("shiftReceipt.hoursAtRate", { rate: formatMoney(s.rate_cents) }), formatMinutes(s.minutes, locale.startsWith("he") ? "he" : "en"));
    pair(t("shiftReceipt.amount"), formatMoney(s.amount_cents), 14, 600);
    if (s.note) para(`${t("shiftReceipt.note")}: ${s.note}`, 12, 400, MUTED, 2);
  });

  rule(10, 12);
  const minutes = d.shifts.reduce((n, s) => n + s.minutes, 0);
  const cents = d.shifts.reduce((n, s) => n + s.amount_cents, 0);
  pair(t("shiftReceipt.totalHours"), formatMinutes(minutes, locale.startsWith("he") ? "he" : "en"), 14, 600);
  pair(t("shiftReceipt.total"), formatMoney(cents), 20, 700, INK);
  rule(6, 12);
  para(t("shiftReceipt.footer"), 11, 400, MUTED, 0, "center");
  return Math.ceil(y + PAD - 4);
}

/** Draws the receipt onto a new canvas (browser only). */
export async function drawShiftReceipt(d: ShiftReceiptData, o: Opts): Promise<HTMLCanvasElement> {
  if (document.fonts?.ready) await document.fonts.ready;
  const font = getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";
  // First pass measures the height, second pass draws at full resolution.
  const probe = document.createElement("canvas").getContext("2d")!;
  const height = paint(probe, d, o, font);
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH * SCALE;
  canvas.height = height * SCALE;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(SCALE, SCALE);
  paint(ctx, d, o, font);
  return canvas;
}

export function canvasToBlob(canvas: HTMLCanvasElement, type: "image/png" | "image/jpeg", quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not create the image"))), type, quality));
}

/**
 * A one-page PDF holding the receipt image: A4 width, taller when the
 * receipt is long. Built by hand (a JPEG can go into a PDF as-is), so no
 * PDF library or font files are needed.
 */
export async function canvasToPdf(canvas: HTMLCanvasElement): Promise<Blob> {
  const jpeg = new Uint8Array(await (await canvasToBlob(canvas, "image/jpeg", 0.92)).arrayBuffer());
  const pageW = 595.28;
  const margin = 28;
  const imgW = pageW - margin * 2;
  const imgH = (imgW * canvas.height) / canvas.width;
  const pageH = Math.max(841.89, imgH + margin * 2);
  const f = (n: number) => n.toFixed(2);
  const content = `q ${f(imgW)} 0 0 ${f(imgH)} ${f(margin)} ${f(pageH - margin - imgH)} cm /Im0 Do Q`;

  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let size = 0;
  const push = (part: string | Uint8Array) => {
    const bytes = typeof part === "string" ? enc.encode(part) : part;
    chunks.push(bytes);
    size += bytes.length;
  };
  const obj = (n: number, body: string) => { offsets[n] = size; push(`${n} 0 obj\n${body}\nendobj\n`); };

  push("%PDF-1.4\n%\xC7\xEC\x8F\xA2\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(pageW)} ${f(pageH)}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  offsets[4] = size;
  push(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
  push(jpeg);
  push("\nendstream\nendobj\n");
  obj(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);

  const xref = size;
  let table = "xref\n0 6\n0000000000 65535 f \n";
  for (let n = 1; n <= 5; n++) table += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  push(`${table}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks as BlobPart[], { type: "application/pdf" });
}
