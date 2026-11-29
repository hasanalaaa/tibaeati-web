/**
 * F4: the one place for image memory limits. WebKit kills a tab on total process memory, so the
 * real budget is bytes per job (inputs + scratch + output); the per-canvas cap also keeps every
 * canvas under the iOS area limit (~16.7 MP), where larger canvases silently draw nothing.
 */

/** Largest canvas the app creates, on every device. ponytail: desktop Chromium could go higher. */
export const CANVAS_PIXEL_BUDGET = 12_000_000;
/** Above this, decoding is downscaled so one bitmap cannot exhaust an iPhone's memory. */
export const MAX_DECODE_PIXELS = 24_000_000;
/** What one job may hold at once. Enhancement at 12 MP × 20 B/px stays just under it. */
export const JOB_BYTE_BUDGET = 256 * 1024 * 1024;

/** Peak bytes per pixel, scratch buffers included. */
const BYTES_PER_PIXEL = {
  /** RGBA canvas plus its encoded copy. */
  canvas: 8,
  /** RGBA readback plus luma/analysis planes. */
  analysis: 12,
  /** RGBA plus float planes of the enhancement filter. */
  enhance: 20,
} as const;
export type JobKind = keyof typeof BYTES_PER_PIXEL;

export const jobBytes = (kind: JobKind, pixels: number): number => pixels * BYTES_PER_PIXEL[kind];

/** Most pixels a job of `kind` may process: within the byte budget and the canvas cap. */
export const maxJobPixels = (kind: JobKind): number =>
  Math.min(CANVAS_PIXEL_BUDGET, Math.floor(JOB_BYTE_BUDGET / BYTES_PER_PIXEL[kind]));

/** Scale in (0, 1] that brings width × height within `maxPixels` and the long side within `maxSide`. */
export function fitScale(
  width: number,
  height: number,
  maxPixels: number,
  maxSide: number = Number.POSITIVE_INFINITY,
): number {
  if (!(width > 0 && height > 0)) return 1;
  return Math.min(1, maxSide / Math.max(width, height), Math.sqrt(maxPixels / (width * height)));
}

/** Integer size after `fitScale`, never below 1 px. */
export function fitSize(
  width: number,
  height: number,
  maxPixels: number,
  maxSide?: number,
): { width: number; height: number } {
  const k = fitScale(width, height, maxPixels, maxSide);
  return {
    width: Math.max(1, Math.floor(width * k)),
    height: Math.max(1, Math.floor(height * k)),
  };
}
