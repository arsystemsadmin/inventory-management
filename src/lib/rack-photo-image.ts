"use client";

import { isDemoMode } from "@/lib/mode";
import { cutOutAlpha, detectItems, type Box, type DetectMode, type Detection, type Pixels } from "@/lib/rack-detect";
import { matchItems, mirrorBoxes, signature, stitchSides, type Rgba } from "@/lib/rack-stitch";

/** Loads a picked photo (phone camera or gallery) as an image element. */
export function loadImage(src: Blob | string): Promise<HTMLImageElement> {
  const url = typeof src === "string" ? src : URL.createObjectURL(src);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image"));
    img.src = url;
  });
}

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("canvas");
  return { c, ctx };
}

/** Runs item detection on a small copy of the photo (fast, a few milliseconds). */
export function detectInImage(img: HTMLImageElement, mode: DetectMode = "auto"): Detection {
  return detectItems(smallPixels(img), mode);
}

function smallPixels(img: HTMLImageElement): Pixels {
  const W = 320;
  const H = Math.round(img.naturalHeight * (W / img.naturalWidth));
  const { ctx } = canvas(W, H);
  ctx.drawImage(img, 0, 0, W, H);
  return ctx.getImageData(0, 0, W, H);
}

/**
 * The back of the rack: finds its items and pairs each front box with its
 * other side. Returns, per front box, the back box (in the back photo's own
 * coordinates) or null when that item couldn't be matched.
 */
export function matchBack(front: HTMLImageElement, frontDet: Detection, boxes: Box[], back: HTMLImageElement):
  { det: Detection; pairs: (Box | null)[] } {
  const fpx = smallPixels(front), bpx = smallPixels(back);
  const det = detectItems(bpx, frontDet.mode);
  const seen = mirrorBoxes(det.boxes).map((box, i) => ({ box, raw: det.boxes[i] })).sort((a, b) => a.box.x - b.box.x);
  // Mirroring the pixels too keeps the colour signature on the same item.
  const sig = (px: Pixels, b: Box, d: Detection) => signature(px, b, d.background, d.threshold);
  const m = matchItems(
    boxes.map((b) => ({ box: b, sig: sig(fpx, b, frontDet) })),
    seen.map((e) => ({ box: e.box, sig: sig(bpx, e.raw, det) })),
  );
  return { det, pairs: m.map((j) => (j >= 0 ? seen[j].raw : null)) };
}

/** The whole rack photo, shrunk for upload (JPEG). */
export function photoForUpload(img: HTMLImageElement, maxDim = isDemoMode ? 640 : 1400): Promise<Blob> {
  const s = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
  const { c, ctx } = canvas(img.naturalWidth * s, img.naturalHeight * s);
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return toBlob(c, "image/jpeg", isDemoMode ? 0.6 : 0.85);
}

function toBlob(c: HTMLCanvasElement, type: string, q?: number): Promise<Blob> {
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("blob"))), type, q));
}

/** One item cut out of a photo, backdrop transparent, at most `maxH` tall. */
function cutRgba(img: HTMLImageElement, box: Box, det: Pick<Detection, "background" | "threshold">, height: number, mirror = false): Rgba {
  const sx = box.x * img.naturalWidth, sy = box.y * img.naturalHeight;
  const sw = box.w * img.naturalWidth, sh = box.h * img.naturalHeight;
  const s = height / sh;
  const { c, ctx } = canvas(sw * s, height);
  if (mirror) { ctx.translate(c.width, 0); ctx.scale(-1, 1); }
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
  const data = ctx.getImageData(0, 0, c.width, c.height);
  const alpha = cutOutAlpha(data, det.background, det.threshold);
  for (let i = 0; i < alpha.length; i++) data.data[i * 4 + 3] = alpha[i];
  return data;
}

async function encode(px: Rgba): Promise<Blob> {
  const { c, ctx } = canvas(px.width, px.height);
  ctx.putImageData(new ImageData(new Uint8ClampedArray(px.data), px.width, px.height), 0, 0);
  // WebP keeps transparency and is small; browsers that can't write it give PNG.
  const webp = await toBlob(c, "image/webp", 0.82);
  return webp.type === "image/webp" ? webp : toBlob(c, "image/png");
}

/**
 * One item cut out of the rack photo, with the backdrop around it made
 * transparent, so it can hang on the drawn rack like the real thing.
 * With the back of the rack as well, the sides hidden by neighbouring items
 * in the front photo are filled in from the back (see rack-stitch.ts).
 */
export async function cutOut(
  img: HTMLImageElement, box: Box, det: Pick<Detection, "background" | "threshold">,
  back?: { img: HTMLImageElement; box: Box; det: Pick<Detection, "background" | "threshold"> } | null,
): Promise<Blob & { stitched?: boolean }> {
  const maxH = isDemoMode ? 320 : 720;
  const sh = box.h * img.naturalHeight, sw = box.w * img.naturalWidth;
  const height = Math.max(8, Math.round(Math.min(sh, maxH, maxH * (sh / Math.max(sw, 1)))));
  const front = cutRgba(img, box, det, height);
  if (back) {
    const s = stitchSides(front, cutRgba(back.img, back.box, back.det, height, true));
    if (s && s.added > 0) return Object.assign(await encode(s.image), { stitched: true });
  }
  return encode(front);
}
