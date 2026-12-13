/**
 * Front + back rack photos, combined into a better picture of each item.
 *
 * On a crowded rail every garment hides part of the next one. From behind the
 * rack the overlap goes the other way, so the side covered in the front photo
 * is usually visible in the back photo. Mirrored, the back photo has the items
 * in the same left-to-right order as the front, so each item can be matched to
 * its other side, lined up, and the part missing from the front filled in.
 *
 * Plain image arithmetic (no AI), on the phone, in a few milliseconds.
 */
import type { Box, Pixels } from "./rack-detect";

/** Mean colour of an item's foreground pixels, used to match front to back. */
export type Signature = { r: number; g: number; b: number };

/** Boxes from the back photo, as seen from the front (mirrored left↔right). */
export function mirrorBoxes(boxes: Box[]): Box[] {
  return boxes.map((b) => ({ ...b, x: 1 - b.x - b.w }));
}

/** Average colour inside the box, ignoring pixels close to the background. */
export function signature(px: Pixels, box: Box, bg: readonly number[], threshold: number): Signature {
  const { width: W, height: H, data } = px;
  const x0 = Math.max(0, Math.floor(box.x * W)), x1 = Math.min(W, Math.ceil((box.x + box.w) * W));
  // Upper two thirds: the garment itself, not the floor or the rack base.
  const y0 = Math.max(0, Math.floor(box.y * H)), y1 = Math.min(H, Math.ceil((box.y + box.h * 0.66) * H));
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * W + x) * 4;
      const d = Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]);
      if (d < threshold) continue;
      r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
    }
  }
  return n ? { r: r / n, g: g / n, b: b / n } : { r: bg[0], g: bg[1], b: bg[2] };
}

const colourDistance = (a: Signature, b: Signature) =>
  Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2) / 441.7; // 0…1

/**
 * Pairs each front item with its back (already mirrored), keeping the order
 * along the rail. Order-preserving alignment (like aligning two sequences),
 * so one item missing from either photo doesn't shift all the others.
 * Returns, for each front index, the matching back index or -1.
 */
export function matchItems(
  front: { box: Box; sig: Signature }[],
  back: { box: Box; sig: Signature }[],
): number[] {
  const n = front.length, m = back.length;
  const out = new Array<number>(n).fill(-1);
  if (!n || !m) return out;
  // Positions relative to each photo's rail span, so a slightly different
  // framing of the two photos still lines up.
  const span = (list: { box: Box }[]) => {
    const l = Math.min(...list.map((e) => e.box.x)), r = Math.max(...list.map((e) => e.box.x + e.box.w));
    return (b: Box) => (b.x + b.w / 2 - l) / Math.max(0.01, r - l);
  };
  const fx = span(front), bx = span(back);
  const cost = (i: number, j: number) => 2 * Math.abs(fx(front[i].box) - bx(back[j].box)) + 1.5 * colourDistance(front[i].sig, back[j].sig);
  const GAP = 0.45;
  const D = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const T = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1)); // 0 match, 1 skip front, 2 skip back
  for (let i = 1; i <= n; i++) { D[i][0] = i * GAP; T[i][0] = 1; }
  for (let j = 1; j <= m; j++) { D[0][j] = j * GAP; T[0][j] = 2; }
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const a = D[i - 1][j - 1] + cost(i - 1, j - 1), b = D[i - 1][j] + GAP, c = D[i][j - 1] + GAP;
      if (a <= b && a <= c) { D[i][j] = a; T[i][j] = 0; } else if (b <= c) { D[i][j] = b; T[i][j] = 1; } else { D[i][j] = c; T[i][j] = 2; }
    }
  }
  for (let i = n, j = m; i > 0 || j > 0;) {
    const t = i === 0 ? 2 : j === 0 ? 1 : T[i][j];
    if (t === 0) { if (cost(i - 1, j - 1) < 0.9) out[i - 1] = j - 1; i--; j--; } else if (t === 1) i--; else j--;
  }
  return out;
}

/** RGBA pixels with transparency (the item cut out of its backdrop). */
export type Rgba = { width: number; height: number; data: Uint8ClampedArray };

export type Stitch = { image: Rgba; offset: number; error: number; added: number };

/**
 * Lines the back cut-out up with the front one (both the same height, hanger
 * at the top) and fills in what the front is missing on either side.
 * The front stays as it is wherever it shows the item; the back only adds
 * width. Returns null when the two don't line up well enough to trust.
 */
export function stitchSides(front: Rgba, back: Rgba): Stitch | null {
  const fw = front.width, bw = back.width, H = Math.min(front.height, back.height);
  if (fw < 4 || bw < 4 || H < 8) return null;
  const solid = (p: Rgba, x: number, y: number) => p.data[(y * p.width + x) * 4 + 3] > 128;

  // Try every horizontal offset with enough overlap; sample rows for speed.
  // Brightness can differ between the two sides of the rack, so for each
  // offset the back is first scaled to the front's level in the overlap.
  const minOverlap = Math.ceil(Math.min(fw, bw) * 0.3);
  const rowStep = Math.max(1, Math.floor(H / 90)), colStep = Math.max(1, Math.floor(Math.min(fw, bw) / 60));
  let best = { dx: 0, err: Infinity, gain: 1 };
  for (let dx = minOverlap - bw; dx <= fw - minOverlap; dx++) {
    const x0 = Math.max(0, dx), x1 = Math.min(fw, dx + bw);
    let sf = 0, sb = 0, n = 0;
    for (let y = 0; y < H; y += rowStep) {
      for (let x = x0; x < x1; x += colStep) {
        if (!solid(front, x, y) || !solid(back, x - dx, y)) continue;
        const i = (y * fw + x) * 4, j = (y * bw + (x - dx)) * 4;
        sf += front.data[i] + front.data[i + 1] + front.data[i + 2];
        sb += back.data[j] + back.data[j + 1] + back.data[j + 2];
        n++;
      }
    }
    if (n < 20) continue;
    const gain = Math.min(1.4, Math.max(0.7, sf / Math.max(1, sb)));
    let err = 0;
    for (let y = 0; y < H; y += rowStep) {
      for (let x = x0; x < x1; x += colStep) {
        if (!solid(front, x, y) || !solid(back, x - dx, y)) continue;
        const i = (y * fw + x) * 4, j = (y * bw + (x - dx)) * 4;
        err += Math.abs(front.data[i] - back.data[j] * gain) + Math.abs(front.data[i + 1] - back.data[j + 1] * gain) + Math.abs(front.data[i + 2] - back.data[j + 2] * gain);
      }
    }
    err /= n * 3;
    if (err < best.err) best = { dx, err, gain };
  }
  const gain = best.gain;
  // Too different: probably not the same item, or a bad crop. Keep the front alone.
  if (!Number.isFinite(best.err) || best.err > 42) return null;

  const left = Math.min(0, best.dx), right = Math.max(fw, best.dx + bw);
  const W = right - left;
  const out = new Uint8ClampedArray(W * H * 4);
  let added = 0;
  for (let y = 0; y < H; y++) {
    for (let X = 0; X < W; X++) {
      const fx = X + left, bxx = fx - best.dx, o = (y * W + X) * 4;
      if (fx >= 0 && fx < fw && solid(front, fx, y)) {
        const i = (y * fw + fx) * 4;
        out[o] = front.data[i]; out[o + 1] = front.data[i + 1]; out[o + 2] = front.data[i + 2]; out[o + 3] = front.data[i + 3];
      } else if (bxx >= 0 && bxx < bw && solid(back, bxx, y)) {
        const j = (y * bw + bxx) * 4;
        out[o] = back.data[j] * gain; out[o + 1] = back.data[j + 1] * gain; out[o + 2] = back.data[j + 2] * gain; out[o + 3] = back.data[j + 3];
        added++;
      }
    }
  }
  return { image: { width: W, height: H, data: out }, offset: best.dx, error: best.err, added };
}
