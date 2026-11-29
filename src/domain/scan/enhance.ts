import type { QualityMetrics } from './metrics';

/**
 * enhance@2 (plan §5.4): separate steps, each one a toggle in the sheet, chosen from the picture's
 * quality@2 metrics. The original is never touched; the caller keeps it.
 *
 * Not here: white balance and "remove shadow" need paper or lid OUTSIDE the card, which a cropped
 * card picture does not have; they belong to the camera scanner (DOCSCAN), before cropping.
 */
export type EnhancePreset = 'none' | 'blackWhite' | 'whiten';

export interface EnhanceOptions {
  /** Stretch black and white points, clipping at most 0.5 % of pixels at each end. */
  readonly levels: boolean;
  /** Unsharp-mask amount 0–1; 0 when the picture is already sharp. */
  readonly sharpen: number;
  /** Edge-preserving smoothing scaled to `noiseSigma`. */
  readonly denoise: boolean;
  readonly noiseSigma: number;
  /** "Black-and-white copy" (grey, levels, whiten) or "Whiten background". */
  readonly preset: EnhancePreset;
}

/** Edge width at or under which a card picture is already sharp. */
const SHARP_MM = 0.15;
/** Edge width at which sharpening is at full amount. */
const SOFT_MM = 0.4;
const DENOISE_FROM_SIGMA = 4;
const CLIP_SHARE = 0.005;
const MAX_LEVELS_GAIN = 2.5;
const UNSHARP_SIGMA = 1.2;
const UNSHARP_MAX = 1.2;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export function defaultEnhanceOptions(m: QualityMetrics): EnhanceOptions {
  return {
    levels: true,
    sharpen:
      m.sharpnessMm === undefined ? 0 : clamp01((m.sharpnessMm - SHARP_MM) / (SOFT_MM - SHARP_MM)),
    denoise: m.noiseSigma > DENOISE_FROM_SIGMA,
    noiseSigma: m.noiseSigma,
    preset: 'none',
  };
}

const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

function gaussianKernel(sigma: number): Float32Array {
  const radius = Math.ceil(sigma * 3);
  const k = Float32Array.from({ length: 2 * radius + 1 }, (_, i) =>
    Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)),
  );
  const sum = k.reduce((a, b) => a + b, 0);
  return k.map((v) => v / sum);
}

/** Edge-clamped separable Gaussian of one channel of `rgba`. */
function blurChannel(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  channel: number,
  kernel: Float32Array,
): Float32Array {
  const radius = (kernel.length - 1) / 2;
  const across = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const sx = Math.min(width - 1, Math.max(0, x + k));
        sum += (rgba[(y * width + sx) * 4 + channel] ?? 0) * (kernel[k + radius] ?? 0);
      }
      across[y * width + x] = sum;
    }
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const sy = Math.min(height - 1, Math.max(0, y + k));
        sum += (across[sy * width + x] ?? 0) * (kernel[k + radius] ?? 0);
      }
      out[y * width + x] = sum;
    }
  return out;
}

function toGrey(rgba: Uint8ClampedArray): void {
  for (let i = 0; i < rgba.length; i += 4) {
    const v = luma(rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0);
    rgba[i] = v;
    rgba[i + 1] = v;
    rgba[i + 2] = v;
  }
}

/** Smooths flat areas only: a pixel far from its blur (an edge, a letter) keeps its value. */
function denoise(rgba: Uint8ClampedArray, width: number, height: number, sigma: number): void {
  const kernel = gaussianKernel(1);
  const limit = 3 * Math.max(1, sigma);
  for (let c = 0; c < 3; c += 1) {
    const blur = blurChannel(rgba, width, height, c, kernel);
    for (let p = 0; p < width * height; p += 1) {
      const v = rgba[p * 4 + c] ?? 0;
      const d = (blur[p] ?? v) - v;
      rgba[p * 4 + c] = v + clamp01(1 - Math.abs(d) / limit) * d;
    }
  }
}

/** Histograms of each pixel's darkest channel, brightest channel and luma. */
function histograms(rgba: Uint8ClampedArray) {
  const low = new Uint32Array(256);
  const high = new Uint32Array(256);
  const mid = new Uint32Array(256);
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i] ?? 0;
    const g = rgba[i + 1] ?? 0;
    const b = rgba[i + 2] ?? 0;
    const lo = Math.min(r, g, b);
    const hi = Math.max(r, g, b);
    const y = Math.round(luma(r, g, b));
    low[lo] = (low[lo] ?? 0) + 1;
    high[hi] = (high[hi] ?? 0) + 1;
    mid[y] = (mid[y] ?? 0) + 1;
  }
  return { low, high, mid };
}

function histPercentile(hist: Uint32Array, total: number, p: number): number {
  let seen = 0;
  for (let v = 0; v < 256; v += 1) {
    seen += hist[v] ?? 0;
    if (seen > p * total) return v;
  }
  return 255;
}

/** The paper: the most common bright level (smoothed over ±2 levels). */
function paperLevel(hist: Uint32Array): number {
  let best = 255;
  let bestCount = -1;
  for (let v = 128; v < 256; v += 1) {
    let count = 0;
    for (let k = -2; k <= 2; k += 1) count += hist[Math.min(255, Math.max(0, v + k))] ?? 0;
    if (count > bestCount) {
      bestCount = count;
      best = v;
    }
  }
  return best;
}

/**
 * Black and white points, applied to all channels alike (hue kept). The black point comes from each
 * pixel's darkest channel and the white point from its brightest, so no channel clips on more than
 * CLIP_SHARE of the pixels (a luma point would clip saturated colours). `whiten` puts the paper
 * at white on purpose.
 */
function levels(rgba: Uint8ClampedArray, whiten: boolean): void {
  const total = rgba.length / 4;
  const { low, high, mid } = histograms(rgba);
  const black = histPercentile(low, total, CLIP_SHARE);
  const white = whiten ? paperLevel(mid) - 2 : histPercentile(high, total, 1 - CLIP_SHARE);
  if (white - black < 40) return;
  const gain = Math.min(MAX_LEVELS_GAIN, 255 / (white - black));
  for (let i = 0; i < rgba.length; i += 4)
    for (let c = 0; c < 3; c += 1) rgba[i + c] = ((rgba[i + c] ?? 0) - black) * gain;
}

function sharpen(rgba: Uint8ClampedArray, width: number, height: number, amount: number): void {
  const kernel = gaussianKernel(UNSHARP_SIGMA);
  const a = amount * UNSHARP_MAX;
  for (let c = 0; c < 3; c += 1) {
    const blur = blurChannel(rgba, width, height, c, kernel);
    for (let p = 0; p < width * height; p += 1) {
      const v = rgba[p * 4 + c] ?? 0;
      rgba[p * 4 + c] = v + a * (v - (blur[p] ?? v));
    }
  }
}

/** Applies the chosen steps to `rgba` in place, in a fixed order; alpha is untouched. */
export function enhanceRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: EnhanceOptions,
): void {
  if (options.preset === 'blackWhite') toGrey(rgba);
  if (options.denoise) denoise(rgba, width, height, options.noiseSigma);
  if (options.levels || options.preset !== 'none') levels(rgba, options.preset !== 'none');
  if (options.sharpen > 0) sharpen(rgba, width, height, options.sharpen);
}
