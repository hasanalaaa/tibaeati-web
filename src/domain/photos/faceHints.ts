import type { Rect, Size } from '../geometry';
import { faceFramingFit } from './layout';

/**
 * FACE-2 (plan §5.6): classical, on-device hints for a personal photo, no model and no download
 * (F5). The face comes from the browser's FaceDetector where it exists, otherwise from the largest
 * skin-coloured blob (YCbCr box) near the middle. Hints, not compliance: each one is advice.
 */
export interface SmallRgba {
  readonly data: ArrayLike<number>;
  readonly width: number;
  readonly height: number;
}

export type PhotoHint =
  'faceTooSmall' | 'faceTooLarge' | 'headCut' | 'busyBackground' | 'sideShadow';

/** Long side of the analysis image. */
export const HINT_MAX_SIDE = 160;
const MIN_FACE_SHARE = 0.015;
const MIN_FILL = 0.4;
/** A face is at most this much taller than wide; the rest of the blob is neck. */
const FACE_ASPECT = 1.3;
const PATCH_W = 0.15;
const PATCH_H = 0.12;
const PATCH_INSET = 0.02;
const MAX_PATCH_SD = 20;
const MAX_PATCH_DIFFERENCE = 45;
const MIN_SIDE_RATIO = 0.65;

const luma = (d: ArrayLike<number>, i: number) =>
  0.299 * (d[i] ?? 0) + 0.587 * (d[i + 1] ?? 0) + 0.114 * (d[i + 2] ?? 0);

function isSkin(d: ArrayLike<number>, i: number): boolean {
  const r = d[i] ?? 0;
  const g = d[i + 1] ?? 0;
  const b = d[i + 2] ?? 0;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return luma(d, i) > 40 && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173;
}

/** The face as a normalised top-left rect, or undefined when no convincing skin blob exists. */
export function skinFace(img: SmallRgba): Rect | undefined {
  const { width: w, height: h, data } = img;
  const mask = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p += 1) mask[p] = isSkin(data, p * 4) ? 1 : 0;
  let best: { area: number; x0: number; y0: number; x1: number; y1: number } | undefined;
  for (let start = 0; start < w * h; start += 1) {
    if (mask[start] !== 1) continue;
    mask[start] = 2;
    const stack = [start];
    let area = 0;
    let sx = 0;
    let [x0, y0, x1, y1] = [w, h, 0, 0];
    while (stack.length > 0) {
      const p = stack.pop() ?? 0;
      const x = p % w;
      const y = (p - x) / w;
      area += 1;
      sx += x;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
        if (q >= 0 && q < w * h && mask[q] === 1) {
          mask[q] = 2;
          stack.push(q);
        }
      }
    }
    const cx = sx / area / w;
    // A hand or a shoulder at the side is not the sitter's face.
    if (cx < 0.2 || cx > 0.8 || y0 > 0.6 * h) continue;
    if (!best || area > best.area) best = { area, x0, y0, x1, y1 };
  }
  if (!best || best.area < MIN_FACE_SHARE * w * h) return undefined;
  const bw = best.x1 - best.x0 + 1;
  const bh = Math.min(best.y1 - best.y0 + 1, FACE_ASPECT * bw);
  if (best.area < MIN_FILL * bw * (best.y1 - best.y0 + 1)) return undefined;
  return { x: best.x0 / w, y: best.y0 / h, width: bw / w, height: bh / h };
}

function patchStats(img: SmallRgba, r: Rect) {
  const { width: w, height: h, data } = img;
  const x0 = Math.floor(r.x * w);
  const y0 = Math.floor(r.y * h);
  const x1 = Math.max(x0 + 1, Math.floor((r.x + r.width) * w));
  const y1 = Math.max(y0 + 1, Math.floor((r.y + r.height) * h));
  const mean = [0, 0, 0];
  let sum = 0;
  let sq = 0;
  let n = 0;
  for (let y = y0; y < y1; y += 1)
    for (let x = x0; x < x1; x += 1) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c += 1) mean[c] = (mean[c] ?? 0) + (data[i + c] ?? 0);
      const l = luma(data, i);
      sum += l;
      sq += l * l;
      n += 1;
    }
  return {
    rgb: mean.map((v) => v / n),
    luma: sum / n,
    sd: Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2)),
  };
}

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** `face` normalised (top-left); `imageSize` is the stored photo's size in pixels. */
export function photoHints(img: SmallRgba, face: Rect | undefined, imageSize: Size): PhotoHint[] {
  const hints: PhotoHint[] = [];
  if (face) {
    const fit = faceFramingFit(face, imageSize);
    if (fit) hints.push(fit === 'tooSmall' ? 'faceTooSmall' : 'faceTooLarge');
    // No room above the face for the forehead and crown.
    if (face.y < 0.25 * face.height) hints.push('headCut');
  }
  // Only the upper corners: a hijab, hair or shoulders lower down are not background.
  const patches = [
    { x: PATCH_INSET, y: PATCH_INSET, width: PATCH_W, height: PATCH_H },
    { x: 1 - PATCH_INSET - PATCH_W, y: PATCH_INSET, width: PATCH_W, height: PATCH_H },
  ]
    .filter((r) => !face || !overlaps(r, face))
    .map((r) => patchStats(img, r));
  const [a, b] = patches;
  const apart =
    a && b ? Math.hypot(...a.rgb.map((v, c) => v - (b.rgb[c] ?? 0))) > MAX_PATCH_DIFFERENCE : false;
  if (patches.some((p) => p.sd > MAX_PATCH_SD) || apart) hints.push('busyBackground');
  if (face) {
    const half = { ...face, width: face.width / 2 };
    const left = patchStats(img, half).luma;
    const right = patchStats(img, { ...half, x: face.x + half.width }).luma;
    if (Math.min(left, right) < MIN_SIDE_RATIO * Math.max(left, right)) hints.push('sideShadow');
  }
  return hints;
}
