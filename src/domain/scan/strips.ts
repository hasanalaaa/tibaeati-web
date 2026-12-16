/**
 * SCAN-TILT: a tilted card used to be cut from one source region holding its whole bounding box.
 * At 45° an ID-1 card at 1200 dpi needs a ~22 MP region, past the 12 MP canvas cap, so the card
 * fell to ~880 dpi. Here the upright card is made in horizontal strips instead: each strip needs
 * only the source under it (plus the Lanczos reach), and the strips join with no seam because each
 * output pixel reads the same source pixels as in one pass. Pure maths, tested against one pass.
 */

/** Source pixels a Lanczos-3 tap can reach past the mapped point, plus rounding slack. */
export const STRIP_HALO = 3 + 2;

export interface StripSource {
  /** Output rows [row, row + rows). */
  readonly row: number;
  readonly rows: number;
  /** Centre of this strip in source pixels (pixel-edge coordinates, like `lanczosRotate`). */
  readonly cx: number;
  readonly cy: number;
  /** Source rectangle to read for it, in whole pixels, before clamping to the page. */
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** Bounding-box size of a strip `width` × `rows` at `angle`, with the halo on every side. */
export function stripBox(width: number, rows: number, angle: number): { w: number; h: number } {
  const c = Math.abs(Math.cos(angle));
  const s = Math.abs(Math.sin(angle));
  return {
    w: Math.ceil(width * c + rows * s) + 2 * STRIP_HALO + 2,
    h: Math.ceil(width * s + rows * c) + 2 * STRIP_HALO + 2,
  };
}

/**
 * Most rows per strip whose source box stays within `maxPixels`, or 0 when even one row does not
 * fit (the caller must lower the density).
 */
export function rowsPerStrip(
  width: number,
  height: number,
  angle: number,
  maxPixels: number,
): number {
  // planStrips rounds the rect outward on both sides (floor/ceil): one more pixel each way.
  const fits = (rows: number) => {
    const box = stripBox(width, rows, angle);
    return (box.w + 1) * (box.h + 1) <= maxPixels;
  };
  if (!fits(1)) return 0;
  let lo = 1;
  let hi = Math.max(1, height);
  if (fits(hi)) return hi;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/**
 * The strips of a `width` × `height` upright card centred at (cx, cy) at `angle` in the source,
 * each at most `rows` tall. Rows of a strip map to the same source points as in one pass.
 */
export function planStrips(
  width: number,
  height: number,
  cx: number,
  cy: number,
  angle: number,
  rows: number,
): StripSource[] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const strips: StripSource[] = [];
  for (let row = 0; row < height; row += rows) {
    const n = Math.min(rows, height - row);
    // Offset of the strip's centre from the card's centre, along the card's y axis.
    const d = row + n / 2 - height / 2;
    const scx = cx - d * s;
    const scy = cy + d * c;
    const box = stripBox(width, n, angle);
    strips.push({
      row,
      rows: n,
      cx: scx,
      cy: scy,
      x0: Math.floor(scx - box.w / 2),
      y0: Math.floor(scy - box.h / 2),
      x1: Math.ceil(scx + box.w / 2),
      y1: Math.ceil(scy + box.h / 2),
    });
  }
  return strips;
}

/**
 * QA-REV: output rows per band when a page region is read at whole-pixel `step` (k = file pixels
 * per output pixel) in pieces that each fit `maxPixels` decoded. Reading at a coarser step so it
 * fits one canvas would keep only 1/step of the file's detail while the card still says the
 * finer density. Each band reads `rows * k / step` decoded rows plus a padding of 6.
 */
export function regionBandRows(
  srcWidth: number,
  k: number,
  step: number,
  maxPixels: number,
): number {
  const cols = srcWidth / step + 5;
  return Math.max(1, Math.floor(((maxPixels / cols - 6) * step) / k));
}
