"use client";

/**
 * Reports to download: a CSV file, a PDF, or PNG images. The PDF and images
 * are drawn by the browser itself (so Hebrew and right-to-left come out
 * exactly as on screen), then saved as pictures of A4 pages.
 */

/** A table cell: what's printed, and (optionally) a plain value for the CSV file. */
export type Cell = string | { text: string; csv: string | number };

export type Report = {
  title: string;
  /** Lines under the title: store, period, filters… */
  subtitle: string[];
  /** Figures shown as tiles above the table. */
  summary?: { label: string; value: string }[];
  columns: { label: string; align?: "start" | "end"; /** Relative width (default 1). */ width?: number }[];
  rows: Cell[][];
  /** "Created …" line. */
  footer: string;
  dir: "rtl" | "ltr";
  /** Without extension. */
  fileName: string;
  /** "Page {{n}} of {{count}}" with the numbers filled in. */
  pageLabel: (n: number, count: number) => string;
};

export type ExportFormat = "pdf" | "image" | "csv";

const text = (c: Cell) => (typeof c === "string" ? c : c.text);
const csvValue = (c: Cell) => (typeof c === "string" ? c : c.csv);

/**
 * File name that every browser and phone keeps: "sales-report-dizengoff-pop-up-2026-12-13".
 * Words that aren't plain Latin (e.g. Hebrew store names) are left out.
 */
export function fileName(kind: string, ...parts: (string | null | undefined)[]) {
  const ascii = parts.filter(Boolean).join(" ").normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 50);
  return [kind, ascii, new Date().toLocaleDateString("en-CA")].filter(Boolean).join("-");
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.rel = "noopener";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function toCsv(r: Report) {
  const esc = (v: string | number) => {
    const s = String(v);
    // Leading = + - @ would run as a formula in Excel.
    const safe = /^[=+\-@]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const lines = [r.columns.map((c) => esc(c.label)).join(","), ...r.rows.map((row) => row.map((c) => esc(csvValue(c))).join(","))];
  // BOM so Excel opens Hebrew as UTF-8.
  return new Blob(["﻿" + lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
}

// A4 at 96 dpi.
const PAGE_W = 794;
const PAGE_H = 1123;
const PAD = 40;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, style: Partial<CSSStyleDeclaration>, content?: string) {
  const e = document.createElement(tag);
  Object.assign(e.style, style);
  if (content !== undefined) e.textContent = content;
  return e;
}

/** Builds the pages off screen. One page holds as many rows as fit; `oneLong` puts everything on one page. */
function buildPages(r: Report, host: HTMLElement, oneLong: boolean) {
  const font = getComputedStyle(document.body).fontFamily;
  const total = r.columns.reduce((n, c) => n + (c.width ?? 1), 0);
  const pages: HTMLElement[] = [];

  const newPage = (first: boolean) => {
    const page = el("div", {
      width: `${PAGE_W}px`, minHeight: oneLong ? "0" : `${PAGE_H}px`, boxSizing: "border-box", padding: `${PAD}px`,
      background: "#ffffff", color: "#111111", fontFamily: font, fontSize: "11px", lineHeight: "1.35", direction: r.dir,
      display: "flex", flexDirection: "column", gap: "10px", position: "relative",
    });
    if (first) {
      page.appendChild(el("div", { fontSize: "20px", fontWeight: "700" }, r.title));
      for (const line of r.subtitle) page.appendChild(el("div", { color: "#555555", fontSize: "11px" }, line));
      if (r.summary?.length) {
        const tiles = el("div", { display: "flex", flexWrap: "wrap", gap: "6px", margin: "4px 0" });
        for (const s of r.summary) {
          const tile = el("div", { border: "1px solid #dddddd", borderRadius: "6px", padding: "6px 10px", minWidth: "96px" });
          tile.appendChild(el("div", { color: "#666666", fontSize: "10px" }, s.label));
          tile.appendChild(el("div", { fontSize: "14px", fontWeight: "700", fontVariantNumeric: "tabular-nums" }, s.value));
          tiles.appendChild(tile);
        }
        page.appendChild(tiles);
      }
    }
    const table = el("table", { width: "100%", borderCollapse: "collapse", tableLayout: "fixed" });
    const head = el("tr", { background: "#f2f2f2" });
    for (const c of r.columns) {
      head.appendChild(el("th", {
        width: `${((c.width ?? 1) / total) * 100}%`, textAlign: c.align === "end" ? "end" : "start", padding: "5px 6px",
        fontWeight: "600", fontSize: "10px", color: "#444444", borderBottom: "1px solid #cccccc",
      }, c.label));
    }
    table.appendChild(head);
    page.appendChild(table);
    host.appendChild(page);
    pages.push(page);
    return table;
  };

  const rowEl = (row: Cell[], i: number) => {
    const tr = el("tr", { background: i % 2 ? "#fafafa" : "#ffffff" });
    row.forEach((c, j) => tr.appendChild(el("td", {
      textAlign: r.columns[j]?.align === "end" ? "end" : "start", padding: "4px 6px", borderBottom: "1px solid #eeeeee",
      verticalAlign: "top", overflowWrap: "anywhere", fontVariantNumeric: "tabular-nums",
    }, text(c))));
    return tr;
  };

  let table = newPage(true);
  const room = PAGE_H - PAD - 24; // leave space for the page number
  r.rows.forEach((row, i) => {
    const tr = rowEl(row, i);
    table.appendChild(tr);
    // The page has a fixed minimum height, so measure where the table ends instead.
    if (!oneLong && table.offsetTop + table.offsetHeight > room && table.rows.length > 2) {
      tr.remove();
      table = newPage(false);
      table.appendChild(tr);
    }
  });
  pages.forEach((p, i) => {
    const foot = el("div", { marginTop: "auto", display: "flex", justifyContent: "space-between", color: "#888888", fontSize: "9px", paddingTop: "8px" });
    foot.appendChild(el("span", {}, r.footer));
    if (pages.length > 1) foot.appendChild(el("span", {}, r.pageLabel(i + 1, pages.length)));
    p.appendChild(foot);
  });
  return pages;
}

async function renderPages(r: Report, oneLong: boolean, pixelRatio: number) {
  const { toPng } = await import("html-to-image");
  const host = el("div", { position: "fixed", top: "0", left: "-20000px", zIndex: "-1", pointerEvents: "none" });
  host.setAttribute("aria-hidden", "true");
  document.body.appendChild(host);
  try {
    const pages = buildPages(r, host, oneLong);
    const out: { png: string; w: number; h: number }[] = [];
    for (const p of pages) {
      const h = p.offsetHeight;
      out.push({ png: await toPng(p, { pixelRatio, backgroundColor: "#ffffff", width: PAGE_W, height: h, cacheBust: false }), w: PAGE_W, h });
    }
    return out;
  } finally {
    host.remove();
  }
}

export async function toPdf(r: Report) {
  const [{ jsPDF }, pages] = await Promise.all([import("jspdf"), renderPages(r, false, 2)]);
  const doc = new jsPDF({ unit: "pt", format: "a4", orientation: "portrait", compress: true });
  const w = doc.internal.pageSize.getWidth();
  pages.forEach((p, i) => {
    if (i) doc.addPage();
    doc.addImage(p.png, "PNG", 0, 0, w, (p.h / p.w) * w, undefined, "FAST");
  });
  doc.setProperties({ title: r.title });
  return doc.output("blob");
}

/** One tall picture when it fits; otherwise one picture per page. */
export async function toImages(r: Report) {
  const long = r.rows.length <= 120;
  const pages = await renderPages(r, long, 2);
  return Promise.all(pages.map(async (p) => (await fetch(p.png)).blob()));
}

export async function exportReport(r: Report, format: ExportFormat) {
  if (format === "csv") { download(toCsv(r), `${r.fileName}.csv`); return; }
  if (format === "pdf") { download(await toPdf(r), `${r.fileName}.pdf`); return; }
  const images = await toImages(r);
  images.forEach((b, i) => download(b, images.length > 1 ? `${r.fileName}-${i + 1}.png` : `${r.fileName}.png`));
}
