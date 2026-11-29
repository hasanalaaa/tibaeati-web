import type { LumaGrid } from './luma';

/**
 * quality@2 (plan §5.3): what is wrong with a card picture, in physical terms, so the app can say
 * why and what to do instead of a bare grade. Shared with enhance@2, which picks its steps from it.
 *
 * Thresholds in `qualityReasons` are provisional: they are set from synthetic cases and must be
 * re-tuned on the owner's labelled dev split (eval), then reported on the holdout.
 */
export interface QualityMetrics {
  /** 10–90 % width of the strongest step edges, worst quartile of tiles; undefined: no edges. */
  readonly sharpnessMm: number | undefined;
  /** Sensor noise in levels (Immerkaer), from the quietest tiles. */
  readonly noiseSigma: number;
  /** Share of the picture in clipped-white blobs that do not touch its border. */
  readonly glareRatio: number;
  /** (98th-percentile luma − 235) / 255: below 0 the whites came out grey. */
  readonly exposureBias: number;
  /** Spread of the bright flat tiles' levels / 255: a lamp or window lighting one end. */
  readonly illuminationVariance: number;
  /** Luma steps across 8 × 8 JPEG block borders / steps elsewhere; ~1 for a clean file. */
  readonly blockiness: number;
}

export type QualityReason = 'blurry' | 'noisy' | 'glare' | 'dark' | 'unevenLight' | 'blocky';

/** Tile side of the metric maps, in grid pixels (the grid is ~1024 px on its long side). */
const TILE = 64;
/** Edges weaker than this step (levels) are texture, not a printable edge. */
const MIN_STEP = 30;
/** An edge still rising after this many pixels is a soft gradient (a portrait), not a step. */
const MAX_WALK = 12;
const MIN_EDGES_PER_TILE = 6;
const GLARE_LEVEL = 250;
const MIN_GLARE_BLOB_SHARE = 0.002;

export const METRICS_MAX_SIDE = 1024;

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
}

/**
 * 10–90 % rise distance of the step through (x, y) along (dx, dy), in pixels; undefined when the
 * step is too weak or never levels off (a gradient).
 */
function edgeWidth(
  grid: LumaGrid,
  x: number,
  y: number,
  dx: number,
  dy: number,
): number | undefined {
  const { width, height, data } = grid;
  const at = (i: number) => data[(y + dy * i) * width + (x + dx * i)] ?? 0;
  const inside = (i: number) => {
    const px = x + dx * i;
    const py = y + dy * i;
    return px >= 0 && py >= 0 && px < width && py < height;
  };
  let lo = 0;
  while (inside(lo - 1) && at(lo - 1) < at(lo)) {
    lo -= 1;
    if (-lo > MAX_WALK) return undefined;
  }
  let hi = 0;
  while (inside(hi + 1) && at(hi + 1) > at(hi)) {
    hi += 1;
    if (hi > MAX_WALK) return undefined;
  }
  const a = at(lo);
  const b = at(hi);
  if (b - a < MIN_STEP) return undefined;
  const cross = (level: number) => {
    for (let i = lo; i < hi; i += 1) {
      const u = at(i);
      const v = at(i + 1);
      if (v >= level) return i + (level - u) / Math.max(1e-6, v - u);
    }
    return hi;
  };
  return cross(a + 0.9 * (b - a)) - cross(a + 0.1 * (b - a));
}

function sharpnessPx(grid: LumaGrid): number | undefined {
  const { width, height, data } = grid;
  const L = (x: number, y: number) => data[y * width + x] ?? 0;
  const tilesX = Math.ceil(width / TILE);
  const tiles = new Map<number, number[]>();
  // Strongest 10 % of the real gradients only.
  const mags: number[] = [];
  const grads: [number, number, number, number][] = [];
  for (let y = 1; y < height - 1; y += 1)
    for (let x = 1; x < width - 1; x += 1) {
      const gx = L(x + 1, y) - L(x - 1, y);
      const gy = L(x, y + 1) - L(x, y - 1);
      const m = Math.abs(gx) + Math.abs(gy);
      if (m < MIN_STEP / 2) continue;
      mags.push(m);
      grads.push([x, y, gx, gy]);
    }
  const strong = percentile(mags, 0.9);
  for (const [x, y, gx, gy] of grads) {
    if (Math.abs(gx) + Math.abs(gy) < strong) continue;
    let w: number | undefined;
    if (Math.abs(gx) >= 2 * Math.abs(gy)) w = edgeWidth(grid, x, y, Math.sign(gx), 0);
    else if (Math.abs(gy) >= 2 * Math.abs(gx)) w = edgeWidth(grid, x, y, 0, Math.sign(gy));
    if (w === undefined) continue;
    const key = Math.floor(y / TILE) * tilesX + Math.floor(x / TILE);
    const list = tiles.get(key) ?? [];
    list.push(w);
    tiles.set(key, list);
  }
  const medians = [...tiles.values()]
    .filter((list) => list.length >= MIN_EDGES_PER_TILE)
    .map((list) => percentile(list, 0.5));
  return medians.length === 0 ? undefined : percentile(medians, 0.75);
}

/** Immerkaer's fast noise estimate per tile; the quietest quarter is the noise, not the art. */
function noiseAndTiles(grid: LumaGrid): { noise: number; flatBright: number[] } {
  const { width, height, data } = grid;
  const L = (x: number, y: number) => data[y * width + x] ?? 0;
  const sigmas: number[] = [];
  const tileStats: { mean: number; sd: number }[] = [];
  for (let ty = 0; ty + 2 < height; ty += TILE)
    for (let tx = 0; tx + 2 < width; tx += TILE) {
      const x1 = Math.min(width - 1, tx + TILE);
      const y1 = Math.min(height - 1, ty + TILE);
      let sum = 0;
      let n = 0;
      let s = 0;
      let s2 = 0;
      for (let y = ty + 1; y < y1; y += 1)
        for (let x = tx + 1; x < x1; x += 1) {
          const v =
            L(x - 1, y - 1) -
            2 * L(x, y - 1) +
            L(x + 1, y - 1) -
            2 * L(x - 1, y) +
            4 * L(x, y) -
            2 * L(x + 1, y) +
            L(x - 1, y + 1) -
            2 * L(x, y + 1) +
            L(x + 1, y + 1);
          sum += Math.abs(v);
          n += 1;
          const c = L(x, y);
          s += c;
          s2 += c * c;
        }
      if (n < 16) continue;
      sigmas.push((Math.sqrt(Math.PI / 2) * sum) / (6 * n));
      const mean = s / n;
      tileStats.push({ mean, sd: Math.sqrt(Math.max(0, s2 / n - mean * mean)) });
    }
  const noise = percentile(sigmas, 0.25);
  const flatBright = tileStats
    .filter((t) => t.mean > 150 && t.sd < 2 * noise + 4)
    .map((t) => t.mean);
  return { noise, flatBright };
}

function glareShare(grid: LumaGrid): number {
  const { width, height, data } = grid;
  const n = width * height;
  const seen = new Uint8Array(n);
  let glare = 0;
  const stack: number[] = [];
  for (let start = 0; start < n; start += 1) {
    if (seen[start] || (data[start] ?? 0) < GLARE_LEVEL) continue;
    seen[start] = 1;
    stack.push(start);
    let area = 0;
    let border = false;
    while (stack.length > 0) {
      const p = stack.pop() ?? 0;
      area += 1;
      const x = p % width;
      const y = (p - x) / width;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) border = true;
      const next = [
        x > 0 ? p - 1 : -1,
        x < width - 1 ? p + 1 : -1,
        y > 0 ? p - width : -1,
        y < height - 1 ? p + width : -1,
      ];
      for (const q of next) {
        if (q < 0 || seen[q] || (data[q] ?? 0) < GLARE_LEVEL) continue;
        seen[q] = 1;
        stack.push(q);
      }
    }
    // White paper reaches the edge of the picture; a reflection sits inside it.
    if (!border && area >= MIN_GLARE_BLOB_SHARE * n) glare += area;
  }
  return n === 0 ? 0 : glare / n;
}

/** Steps larger than this are artwork edges, which may fall on a block border by chance. */
const MAX_BLOCK_STEP = 12;

/**
 * Steps across 8-px block borders against steps inside blocks, on the picture as stored, counted in
 * smooth areas only: that is where JPEG blocks show.
 */
export function blockiness(rgba: ArrayLike<number>, width: number, height: number): number {
  const luma = (p: number) =>
    0.299 * (rgba[p * 4] ?? 0) + 0.587 * (rgba[p * 4 + 1] ?? 0) + 0.114 * (rgba[p * 4 + 2] ?? 0);
  let border = 0;
  let borderN = 0;
  let inner = 0;
  let innerN = 0;
  // Every 4th row and column is plenty, and keeps a 12 MP photo fast.
  for (let y = 0; y < height; y += 4)
    for (let x = 0; x + 1 < width; x += 1) {
      const d = Math.abs(luma(y * width + x + 1) - luma(y * width + x));
      if (d > MAX_BLOCK_STEP) continue;
      if (x % 8 === 7) {
        border += d;
        borderN += 1;
      } else {
        inner += d;
        innerN += 1;
      }
    }
  for (let x = 0; x < width; x += 4)
    for (let y = 0; y + 1 < height; y += 1) {
      const d = Math.abs(luma((y + 1) * width + x) - luma(y * width + x));
      if (d > MAX_BLOCK_STEP) continue;
      if (y % 8 === 7) {
        border += d;
        borderN += 1;
      } else {
        inner += d;
        innerN += 1;
      }
    }
  const b = border / Math.max(1, borderN);
  const i = inner / Math.max(1, innerN);
  // Flat fills give 0 / 0; a floor on the inner steps keeps flat-inside blocks measurable.
  return b < 0.05 ? 1 : b / Math.max(i, 0.5);
}

/**
 * `grid`: luma at up to METRICS_MAX_SIDE; `pxPerMM`: grid pixels per millimetre of the card;
 * `blocks`: `blockiness` measured on the stored picture (block borders do not survive resizing).
 */
export function measureQuality(grid: LumaGrid, pxPerMM: number, blocks: number): QualityMetrics {
  const sharp = sharpnessPx(grid);
  const { noise, flatBright } = noiseAndTiles(grid);
  const spread =
    flatBright.length >= 6 ? (percentile(flatBright, 0.9) - percentile(flatBright, 0.1)) / 255 : 0;
  return {
    sharpnessMm: sharp === undefined ? undefined : sharp / Math.max(1e-6, pxPerMM),
    noiseSigma: noise,
    glareRatio: glareShare(grid),
    exposureBias: (percentile(Array.from(grid.data), 0.98) - 235) / 255,
    illuminationVariance: spread,
    blockiness: blocks,
  };
}

/** What to tell the user, worst first. Provisional thresholds (see the header). */
export function qualityReasons(m: QualityMetrics): QualityReason[] {
  const reasons: QualityReason[] = [];
  if (m.sharpnessMm !== undefined && m.sharpnessMm > 0.3) reasons.push('blurry');
  if (m.glareRatio > 0.01) reasons.push('glare');
  if (m.exposureBias < -0.33) reasons.push('dark');
  if (m.illuminationVariance > 0.18) reasons.push('unevenLight');
  if (m.noiseSigma > 6) reasons.push('noisy');
  if (m.blockiness > 1.35) reasons.push('blocky');
  return reasons;
}
