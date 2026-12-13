/**
 * Finds the separate items in a photo of a clothes rack or a jewelry tray,
 * with plain image processing (no AI, nothing leaves the phone).
 *
 * 1. Background: the most common colour in the photo (the wall, backdrop or
 *    tray), and how far a pixel must differ from it to count as "something".
 * 2. Racks: the rail is the topmost long horizontal line. Garments hang under
 *    it side by side, so the area below the rail is cut into columns wherever
 *    the colour or the hem length changes sharply, or where there's a gap.
 *    Thin things (poles, hanger wire) are removed first.
 * 3. Trays / flat lays (no rail found): each separate blob is an item.
 *
 * It's a first guess: people remove wrong boxes and draw missed ones.
 * Boxes come back as fractions of the photo (0..1).
 */

export type Box = { x: number; y: number; w: number; h: number };
export type Pixels = { width: number; height: number; data: Uint8ClampedArray | Uint8Array };
export type DetectMode = "auto" | "rack" | "tray";
export type Detection = { mode: "rack" | "tray"; boxes: Box[]; background: [number, number, number]; threshold: number };

const dist = (r: number, g: number, b: number, bg: readonly number[]) => {
  const dr = r - bg[0], dg = g - bg[1], db = b - bg[2];
  // Weighted towards how the eye sees difference (green counts most).
  return Math.sqrt(0.3 * dr * dr + 0.59 * dg * dg + 0.11 * db * db);
};

/** Most common colour (coarse bins), averaged inside its bin. */
export function backgroundColor(px: Pixels): [number, number, number] {
  const { data } = px;
  const n = px.width * px.height;
  const counts = new Uint32Array(4096);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    counts[((data[o] >> 4) << 8) | ((data[o + 1] >> 4) << 4) | (data[o + 2] >> 4)]++;
  }
  // Bins next to each other split one backdrop: score a bin with its neighbours.
  let best = 0, bestScore = -1;
  for (let bin = 0; bin < 4096; bin++) {
    if (!counts[bin]) continue;
    const r = bin >> 8, g = (bin >> 4) & 15, b = bin & 15;
    let s = 0;
    for (let dr = -1; dr <= 1; dr++) for (let dg = -1; dg <= 1; dg++) for (let db = -1; db <= 1; db++) {
      const rr = r + dr, gg = g + dg, bb = b + db;
      if (rr < 0 || gg < 0 || bb < 0 || rr > 15 || gg > 15 || bb > 15) continue;
      s += counts[(rr << 8) | (gg << 4) | bb];
    }
    if (s > bestScore) { bestScore = s; best = bin; }
  }
  const br = best >> 8, bgg = (best >> 4) & 15, bb = best & 15;
  let sr = 0, sg = 0, sb = 0, c = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (Math.abs((data[o] >> 4) - br) <= 1 && Math.abs((data[o + 1] >> 4) - bgg) <= 1 && Math.abs((data[o + 2] >> 4) - bb) <= 1) {
      sr += data[o]; sg += data[o + 1]; sb += data[o + 2]; c++;
    }
  }
  return c ? [sr / c, sg / c, sb / c] : [255, 255, 255];
}

/** 1 where the pixel stands out from the background. */
export function foregroundMask(px: Pixels, bg: readonly number[], threshold: number): Uint8Array {
  const n = px.width * px.height;
  const m = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (dist(px.data[o], px.data[o + 1], px.data[o + 2], bg) > threshold) m[i] = 1;
  }
  return m;
}

/** How different "different" is: from the spread of the backdrop's own pixels (shadows, texture). */
function pickThreshold(px: Pixels, bg: readonly number[]): number {
  const ds: number[] = [];
  const step = Math.max(1, Math.floor((px.width * px.height) / 20000));
  for (let i = 0; i < px.width * px.height; i += step) {
    const o = i * 4;
    ds.push(dist(px.data[o], px.data[o + 1], px.data[o + 2], bg));
  }
  ds.sort((a, b) => a - b);
  // The backdrop is the lower part of the distances; its spread sets the bar.
  const q = (p: number) => ds[Math.min(ds.length - 1, Math.floor(p * ds.length))];
  const spread = q(0.3);
  return Math.max(22, Math.min(60, spread * 3 + 16));
}

function erode(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  // Separable: horizontal then vertical minimum.
  const tmp = new Uint8Array(m.length), out = new Uint8Array(m.length);
  for (let y = 0; y < h; y++) {
    let run = 0;
    const row = y * w;
    // Distance to the nearest 0 on each side, kept with two passes.
    const left = new Int32Array(w), right = new Int32Array(w);
    for (let x = 0; x < w; x++) { run = m[row + x] ? run + 1 : 0; left[x] = run; }
    run = 0;
    for (let x = w - 1; x >= 0; x--) { run = m[row + x] ? run + 1 : 0; right[x] = run; }
    for (let x = 0; x < w; x++) tmp[row + x] = left[x] > r && right[x] > r ? 1 : 0;
  }
  for (let x = 0; x < w; x++) {
    let run = 0;
    const up = new Int32Array(h), down = new Int32Array(h);
    for (let y = 0; y < h; y++) { run = tmp[y * w + x] ? run + 1 : 0; up[y] = run; }
    run = 0;
    for (let y = h - 1; y >= 0; y--) { run = tmp[y * w + x] ? run + 1 : 0; down[y] = run; }
    for (let y = 0; y < h; y++) out[y * w + x] = up[y] > r && down[y] > r ? 1 : 0;
  }
  return out;
}

function dilate(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const inv = new Uint8Array(m.length);
  for (let i = 0; i < m.length; i++) inv[i] = m[i] ? 0 : 1;
  const e = erode(inv, w, h, r);
  for (let i = 0; i < e.length; i++) e[i] = e[i] ? 0 : 1;
  return e;
}

/** Removes thin lines (poles, wire, the rail itself) and specks. */
export const openMask = (m: Uint8Array, w: number, h: number, r: number) => dilate(erode(m, w, h, r), w, h, r);

/** The rail: topmost row where something runs across most of the photo. */
function findRail(m: Uint8Array, w: number, h: number): number | null {
  for (let y = 0; y < Math.floor(h * 0.6); y++) {
    let longest = 0, run = 0;
    for (let x = 0; x < w; x++) { run = m[y * w + x] ? run + 1 : 0; if (run > longest) longest = run; }
    if (longest > w * 0.45) return y;
  }
  return null;
}

function smooth(a: number[], r: number): number[] {
  return a.map((_, i) => {
    let s = 0, c = 0;
    for (let j = Math.max(0, i - r); j <= Math.min(a.length - 1, i + r); j++) { s += a[j]; c++; }
    return s / c;
  });
}

function detectRack(px: Pixels, mask: Uint8Array, railY: number): Box[] {
  const { width: w, height: h, data } = px;
  // Garments are wide and tall; poles and wire are a few pixels.
  const solid = openMask(mask, w, h, Math.max(1, Math.round(w / 110)));
  const top = Math.min(h - 1, railY + 2);
  // Per column: where the garment starts and ends below the rail.
  const colTop: number[] = [], colBot: number[] = [], cover: number[] = [];
  // The garment ends at its hem: the first real gap going down. Whatever is
  // further down (the rack's base, wheels, a shadow) isn't part of it.
  const gap = Math.max(3, Math.round(h * 0.03));
  for (let x = 0; x < w; x++) {
    let first = -1, last = -1, n = 0, empty = 0;
    for (let y = top; y < h; y++) {
      if (solid[y * w + x]) {
        if (first < 0) first = y;
        last = y; n++; empty = 0;
      } else if (first >= 0 && ++empty > gap) break;
    }
    colTop.push(first); colBot.push(last); cover.push(n);
  }
  const maxCover = Math.max(...cover, 1);
  const occupied = cover.map((c) => c > maxCover * 0.18);
  // A pole in front of a garment leaves a gap a few pixels wide: bridge it.
  const bridge = Math.max(2, Math.round(w / 60));
  for (let i = 0; i < w; i++) {
    if (occupied[i] || i === 0 || !occupied[i - 1]) continue;
    let j = i;
    while (j < w && !occupied[j]) j++;
    if (j < w && j - i <= bridge) {
      for (let q = i; q < j; q++) {
        occupied[q] = true;
        // Borrow the neighbours' extent for the bridged columns.
        colTop[q] = Math.min(colTop[i - 1], colTop[j]);
        colBot[q] = Math.max(colBot[i - 1], colBot[j]);
      }
    }
    i = j;
  }

  // Body colour per column: upper half of the garment, where nothing overlaps the front.
  const col: [number, number, number][] = [];
  for (let x = 0; x < w; x++) {
    if (!occupied[x]) { col.push([0, 0, 0]); continue; }
    const y0 = colTop[x], y1 = colTop[x] + Math.max(4, Math.round((colBot[x] - colTop[x]) * 0.5));
    let r = 0, g = 0, b = 0, c = 0;
    for (let y = y0; y <= Math.min(h - 1, y1); y++) {
      if (!solid[y * w + x]) continue;
      const o = (y * w + x) * 4;
      r += data[o]; g += data[o + 1]; b += data[o + 2]; c++;
    }
    col.push(c ? [r / c, g / c, b / c] : [0, 0, 0]);
  }
  const R = smooth(col.map((c) => c[0]), 1), G = smooth(col.map((c) => c[1]), 1), B = smooth(col.map((c) => c[2]), 1);
  const hem = smooth(colBot.map((v) => (v < 0 ? 0 : v)), 1);

  // Edge score between garments: colour jump + hem jump, compared a few columns apart.
  const k = Math.max(2, Math.round(w / 90));
  const score: number[] = new Array(w).fill(0);
  for (let x = k; x < w - k; x++) {
    if (!occupied[x - k] || !occupied[x + k]) continue;
    const dc = dist(R[x - k], G[x - k], B[x - k], [R[x + k], G[x + k], B[x + k]]);
    const dh = Math.abs(hem[x - k] - hem[x + k]) / h;
    score[x] = dc / 26 + dh / 0.06;
  }

  // Cut at strong local peaks, keeping every piece at least ~3.5% of the width.
  const minW = Math.max(4, Math.round(w * 0.035));
  const segments: [number, number][] = [];
  let x = 0;
  while (x < w) {
    while (x < w && !occupied[x]) x++;
    if (x >= w) break;
    let start = x;
    while (x < w && occupied[x]) x++;
    let end = x - 1;
    // Narrow parts at the sides (a flared hem, a sleeve) belong to the outer pieces.
    const hangs = (i: number) => cover[i] > 0 && colTop[i] >= 0 && colTop[i] - top < h * 0.25;
    while (start > 0 && hangs(start - 1) && !occupied[start - 1]) start--;
    while (end < w - 1 && hangs(end + 1) && !occupied[end + 1]) end++;
    x = end + 1;
    if (end - start + 1 < minW) continue;
    const cuts: number[] = [];
    const peaks = [];
    for (let i = start + minW; i <= end - minW; i++) {
      if (score[i] >= 1 && score[i] >= score[i - 1] && score[i] >= score[i + 1]) peaks.push(i);
    }
    // Strongest first, skipping any too close to a cut already made.
    peaks.sort((a, b) => score[b] - score[a]);
    for (const p of peaks) if (cuts.every((c) => Math.abs(c - p) >= minW)) cuts.push(p);
    cuts.sort((a, b) => a - b);
    let s = start;
    for (const c of cuts) { segments.push([s, c]); s = c + 1; }
    segments.push([s, end]);
  }

  return segments.map(([x0, x1]) => {
    let yTop = h, yBot = 0;
    for (let i = x0; i <= x1; i++) {
      if (colTop[i] >= 0 && colTop[i] < yTop) yTop = colTop[i];
      if (colBot[i] > yBot) yBot = colBot[i];
    }
    // Include the hanger up to the rail.
    const y0 = Math.max(0, Math.min(yTop, railY + 1));
    return { x: x0 / w, y: y0 / h, w: (x1 - x0 + 1) / w, h: Math.max(1, yBot - y0 + 1) / h };
  }).filter((b) => b.h > 0.08);
}

function detectBlobs(px: Pixels, mask: Uint8Array): Box[] {
  const { width: w, height: h } = px;
  // Close small gaps inside a piece (chain links, stones), then drop specks.
  const m = openMask(dilate(mask, w, h, 1), w, h, 1);
  const seen = new Int32Array(w * h).fill(-1);
  const boxes: (Box & { n: number })[] = [];
  const stack: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (!m[i] || seen[i] >= 0) continue;
    let x0 = w, y0 = h, x1 = 0, y1 = 0, n = 0;
    stack.push(i); seen[i] = boxes.length;
    while (stack.length) {
      const p = stack.pop()!;
      const px_ = p % w, py = (p - px_) / w;
      n++;
      if (px_ < x0) x0 = px_; if (px_ > x1) x1 = px_; if (py < y0) y0 = py; if (py > y1) y1 = py;
      const nb = [p - 1, p + 1, p - w, p + w];
      for (let j = 0; j < 4; j++) {
        const q = nb[j];
        if (q < 0 || q >= w * h) continue;
        if ((j === 0 && px_ === 0) || (j === 1 && px_ === w - 1)) continue;
        if (m[q] && seen[q] < 0) { seen[q] = boxes.length; stack.push(q); }
      }
    }
    boxes.push({ x: x0 / w, y: y0 / h, w: (x1 - x0 + 1) / w, h: (y1 - y0 + 1) / h, n });
  }
  const total = w * h;
  let kept = boxes.filter((b) => b.n > total * 0.0015 && b.w * b.h < 0.6);
  // Pieces split in two (a ring and its stone): merge boxes that overlap.
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < kept.length; i++) for (let j = i + 1; j < kept.length; j++) {
      const a = kept[i], b = kept[j];
      const pad = 0.01;
      if (a.x - pad < b.x + b.w && b.x - pad < a.x + a.w && a.y - pad < b.y + b.h && b.y - pad < a.y + a.h) {
        const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
        kept[i] = { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y, n: a.n + b.n };
        kept.splice(j, 1);
        merged = true;
        break outer;
      }
    }
  }
  kept = kept.sort((a, b) => (Math.abs(a.y - b.y) < 0.08 ? a.x - b.x : a.y - b.y));
  return kept.map(({ x, y, w: bw, h: bh }) => ({ x, y, w: bw, h: bh }));
}

/** Pads a box a little (so nothing is cut off) and keeps it inside the photo. */
export function padBox(b: Box, pad = 0.01): Box {
  const x = Math.max(0, b.x - pad), y = Math.max(0, b.y - pad);
  return { x, y, w: Math.min(1, b.x + b.w + pad) - x, h: Math.min(1, b.y + b.h + pad) - y };
}

export function detectItems(px: Pixels, mode: DetectMode = "auto"): Detection {
  const background = backgroundColor(px);
  const threshold = pickThreshold(px, background);
  const mask = foregroundMask(px, background, threshold);
  const rail = mode === "tray" ? null : findRail(mask, px.width, px.height);
  if (rail !== null) {
    const boxes = detectRack(px, mask, rail);
    if (boxes.length || mode === "rack") return { mode: "rack", boxes: boxes.map((b) => padBox(b, 0.005)), background, threshold };
  }
  return { mode: "tray", boxes: detectBlobs(px, mask).map((b) => padBox(b)), background, threshold };
}

/**
 * Background → transparent for a cut-out of one item: only backdrop that
 * touches the edge of the crop is removed, so light patches inside the item
 * (a white collar on a white wall) stay.
 */
export function cutOutAlpha(px: Pixels, bg: readonly number[], threshold: number): Uint8Array {
  const { width: w, height: h, data } = px;
  const n = w * h;
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) { const o = i * 4; d[i] = dist(data[o], data[o + 1], data[o + 2], bg); }
  const outside = new Uint8Array(n);
  const q: number[] = [];
  const near = threshold * 0.9;
  const push = (i: number) => { if (!outside[i] && d[i] < near) { outside[i] = 1; q.push(i); } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (q.length) {
    const p = q.pop()!;
    const x = p % w;
    if (x > 0) push(p - 1);
    if (x < w - 1) push(p + 1);
    if (p >= w) push(p - w);
    if (p < n - w) push(p + w);
  }
  const alpha = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!outside[i]) { alpha[i] = 255; continue; }
    // Soft edge: almost-background pixels fade instead of a hard cut.
    alpha[i] = Math.max(0, Math.min(255, Math.round(((d[i] - near * 0.5) / (near * 0.5)) * 255)));
  }
  return alpha;
}
