/**
 * IMP-2: whether a rendered page is a photo or scan (many colours: sensor noise, gradients) or flat
 * vector art (few colours: fills, text and its anti-aliasing). Photos are stored as JPEG q 0.95,
 * where PNG would be five to ten times larger for no visible gain; flat pages stay lossless PNG.
 */

/** Distinct colours per sample above which a page counts as photographic. */
const PHOTO_DISTINCT_RATIO = 0.05;
/** Below this many samples the ratio is noise; such tiny pages stay PNG. */
const MIN_SAMPLES = 1024;

/** `rgba`: pixels sampled across the page (any order). */
export function isPhotographic(rgba: Uint8ClampedArray): boolean {
  const samples = Math.floor(rgba.length / 4);
  if (samples < MIN_SAMPLES) return false;
  const seen = new Set<number>();
  for (let i = 0; i < samples * 4; i += 4) {
    seen.add(((rgba[i] ?? 0) << 16) | ((rgba[i + 1] ?? 0) << 8) | (rgba[i + 2] ?? 0));
  }
  return seen.size > samples * PHOTO_DISTINCT_RATIO;
}
