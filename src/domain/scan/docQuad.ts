/**
 * DOCSCAN auto quad (plan §5.5-2): the four edges of a card in a phone photo. Straight edges are
 * found as lines (a gradient-oriented Hough transform: each edge pixel votes only for lines along
 * its own edge direction, so table texture spreads its votes thin), grouped into two near-
 * horizontal and two near-vertical sides, and every candidate is scored by how much of its outline
 * is real edge and by how close its rectified aspect is to the chosen card's. Low confidence never
 * blocks: the caller pre-places the corners at an inset and the user fixes them.
 */
import type { LumaGrid } from './luma';
import { rectifiedAspect, type Quad, type XY } from './perspective';

export const DOC_QUAD_MAX_SIDE = 512;
/** Below this the outline is a guess: the editor opens with inset corners instead. */
export const DOC_QUAD_MIN_CONFIDENCE = 0.45;

const THETA_BINS = 180;
/** Votes per pixel either side of its own edge angle (in 1° bins): wide spreads fan short text edges. */
const VOTE_SPREAD = 1;
/** Text and stripes on the card outvote its own outline, so keep plenty of candidates. */
const PEAKS = 40;
const PER_FAMILY = 14;
/** Lines closer than this everywhere across the picture are one edge. */
const SAME_LINE_PX = 6;
const MIN_PEAK_SHARE = 0.03;
const SIDE_SAMPLES = 48;
const MIN_AREA_SHARE = 0.08;
/** ln-aspect error at which the aspect score falls to 1/e. */
const ASPECT_TOLERANCE = 0.12;

interface Line {
  readonly theta: number;
  readonly rho: number;
}

export interface DocQuadResult {
  /** In grid pixels. */
  readonly quad: Quad;
  readonly confidence: number;
}

function gradients(grid: LumaGrid) {
  const { width: w, height: h, data } = grid;
  // 3 × 3 binomial smoothing first: sensor noise would otherwise vote everywhere.
  const at = (x: number, y: number) =>
    data[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))] ?? 0;
  const s = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1)
    for (let x = 0; x < w; x += 1) {
      s[y * w + x] =
        (at(x - 1, y - 1) +
          2 * at(x, y - 1) +
          at(x + 1, y - 1) +
          2 * at(x - 1, y) +
          4 * at(x, y) +
          2 * at(x + 1, y) +
          at(x - 1, y + 1) +
          2 * at(x, y + 1) +
          at(x + 1, y + 1)) /
        16;
    }
  const S = (x: number, y: number) => s[y * w + x] ?? 0;
  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
  const mag = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y += 1)
    for (let x = 1; x < w - 1; x += 1) {
      const p = y * w + x;
      const dx =
        S(x + 1, y - 1) +
        2 * S(x + 1, y) +
        S(x + 1, y + 1) -
        S(x - 1, y - 1) -
        2 * S(x - 1, y) -
        S(x - 1, y + 1);
      const dy =
        S(x - 1, y + 1) +
        2 * S(x, y + 1) +
        S(x + 1, y + 1) -
        S(x - 1, y - 1) -
        2 * S(x, y - 1) -
        S(x + 1, y - 1);
      gx[p] = dx;
      gy[p] = dy;
      mag[p] = Math.hypot(dx, dy);
    }
  return { gx, gy, mag };
}

function edgeThreshold(mag: Float32Array): number {
  const sample: number[] = [];
  for (let i = 0; i < mag.length; i += 7) sample.push(mag[i] ?? 0);
  sample.sort((a, b) => a - b);
  const q = (p: number) => sample[Math.floor(sample.length * p)] ?? 0;
  // Above the table's grain: a fifth of the strongest edges' response, at least.
  return Math.max(40, q(0.9), 0.2 * q(0.995));
}

function houghLines(
  w: number,
  h: number,
  grads: ReturnType<typeof gradients>,
  limit: number,
): Line[] {
  const { gx, gy, mag } = grads;
  const diag = Math.ceil(Math.hypot(w, h));
  const rhoBins = 2 * diag + 1;
  const acc = new Float32Array(THETA_BINS * rhoBins);
  const cos = Float32Array.from({ length: THETA_BINS }, (_, t) =>
    Math.cos((t * Math.PI) / THETA_BINS),
  );
  const sin = Float32Array.from({ length: THETA_BINS }, (_, t) =>
    Math.sin((t * Math.PI) / THETA_BINS),
  );
  for (let y = 1; y < h - 1; y += 1)
    for (let x = 1; x < w - 1; x += 1) {
      const p = y * w + x;
      const m = mag[p] ?? 0;
      if (m < limit) continue;
      // The line's normal is the gradient direction, folded into [0, π).
      // Clipped: a long, soft card edge must outvote short, contrasty print.
      const vote = Math.min(m, 2 * limit);
      let phi = Math.atan2(gy[p] ?? 0, gx[p] ?? 0);
      if (phi < 0) phi += Math.PI;
      const center = Math.round((phi / Math.PI) * THETA_BINS);
      for (let d = -VOTE_SPREAD; d <= VOTE_SPREAD; d += 1) {
        const t = (((center + d) % THETA_BINS) + THETA_BINS) % THETA_BINS;
        const r = Math.round(x * (cos[t] ?? 0) + y * (sin[t] ?? 0)) + diag;
        acc[t * rhoBins + r] = (acc[t * rhoBins + r] ?? 0) + vote;
      }
    }
  // Local maxima, strongest first; a line that runs within a few pixels of one already taken,
  // across the whole picture, is the same edge seen at a neighbouring angle.
  const peaks: number[] = [];
  let top = 0;
  for (const v of acc) top = Math.max(top, v);
  for (let t = 0; t < THETA_BINS; t += 1)
    for (let r = 1; r < rhoBins - 1; r += 1) {
      const v = acc[t * rhoBins + r] ?? 0;
      if (v < MIN_PEAK_SHARE * top) continue;
      let isMax = true;
      for (let dt = -1; dt <= 1 && isMax; dt += 1)
        for (let dr = -1; dr <= 1; dr += 1) {
          const tt = t + dt;
          if ((dt === 0 && dr === 0) || tt < 0 || tt >= THETA_BINS) continue;
          if ((acc[tt * rhoBins + r + dr] ?? 0) > v) {
            isMax = false;
            break;
          }
        }
      if (isMax) peaks.push(t * rhoBins + r);
    }
  peaks.sort((a, b) => (acc[b] ?? 0) - (acc[a] ?? 0));
  const lines: Line[] = [];
  for (const p of peaks) {
    if (lines.length >= PEAKS) break;
    const line = {
      theta: (Math.floor(p / rhoBins) * Math.PI) / THETA_BINS,
      rho: (p % rhoBins) - diag,
    };
    if (!lines.some((l) => sameLine(l, line, w, h))) lines.push(line);
  }
  return lines;
}

/** Where a line crosses the picture's two opposite borders (left/right, or top/bottom if steep). */
function crossings(l: Line, w: number, h: number): readonly [number, number] {
  const c = Math.cos(l.theta);
  const s = Math.sin(l.theta);
  return Math.abs(s) >= Math.abs(c)
    ? [l.rho / s, (l.rho - w * c) / s]
    : [l.rho / c, (l.rho - h * s) / c];
}

function sameLine(a: Line, b: Line, w: number, h: number): boolean {
  const steepA = Math.abs(Math.sin(a.theta)) < Math.abs(Math.cos(a.theta));
  const steepB = Math.abs(Math.sin(b.theta)) < Math.abs(Math.cos(b.theta));
  if (steepA !== steepB) return false;
  const [a0, a1] = crossings(a, w, h);
  const [b0, b1] = crossings(b, w, h);
  return Math.abs(a0 - b0) < SAME_LINE_PX && Math.abs(a1 - b1) < SAME_LINE_PX;
}

function intersect(a: Line, b: Line): XY | undefined {
  const det = Math.cos(a.theta) * Math.sin(b.theta) - Math.sin(a.theta) * Math.cos(b.theta);
  if (Math.abs(det) < 1e-6) return undefined;
  return [
    (a.rho * Math.sin(b.theta) - b.rho * Math.sin(a.theta)) / det,
    (b.rho * Math.cos(a.theta) - a.rho * Math.cos(b.theta)) / det,
  ];
}

function convexArea(q: Quad): number | undefined {
  let sign = 0;
  let area = 0;
  for (let i = 0; i < 4; i += 1) {
    const [ax, ay] = q[i] ?? [0, 0];
    const [bx, by] = q[(i + 1) % 4] ?? [0, 0];
    const [cx, cy] = q[(i + 2) % 4] ?? [0, 0];
    const z = Math.sign((bx - ax) * (cy - by) - (by - ay) * (cx - bx));
    if (z === 0 || (sign !== 0 && z !== sign)) return undefined;
    sign = z;
    area += ax * by - bx * ay;
  }
  return Math.abs(area) / 2;
}

/** Share of the outline that sits on a strong edge. */
function support(q: Quad, w: number, mag: Float32Array, limit: number): number {
  const fractions: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const [ax, ay] = q[i] ?? [0, 0];
    const [bx, by] = q[(i + 1) % 4] ?? [0, 0];
    const len = Math.max(1e-9, Math.hypot(bx - ax, by - ay));
    const nx = -(by - ay) / len;
    const ny = (bx - ax) / len;
    let hits = 0;
    for (let k = 0; k < SIDE_SAMPLES; k += 1) {
      const f = (k + 0.5) / SIDE_SAMPLES;
      const x = ax + (bx - ax) * f;
      const y = ay + (by - ay) * f;
      for (const d of [-1.5, 0, 1.5]) {
        const px = Math.round(x + nx * d);
        const py = Math.round(y + ny * d);
        if (px >= 0 && px < w && (mag[py * w + px] ?? 0) >= limit) {
          hits += 1;
          break;
        }
      }
    }
    fractions.push(hits / SIDE_SAMPLES);
  }
  const mean = fractions.reduce((a, b) => a + b, 0) / 4;
  return 0.5 * mean + 0.5 * Math.min(...fractions);
}

/** TL, TR, BR, BL in image orientation from four corners in any order. */
export function orderCorners(pts: readonly XY[]): Quad {
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  // Clockwise on screen (y grows downwards) starting from the corner nearest the top-left.
  const sorted = [...pts].sort(
    (a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx),
  );
  let start = 0;
  let bestSum = Infinity;
  sorted.forEach(([x, y], i) => {
    if (x + y < bestSum) {
      bestSum = x + y;
      start = i;
    }
  });
  const at = (i: number): XY => sorted[(start + i) % 4] ?? [0, 0];
  return [at(0), at(1), at(2), at(3)];
}

/**
 * The best card outline in `grid`, or undefined when no candidate is even plausible.
 * `aspect`: the chosen card's width / height (either orientation is accepted).
 */
export function findDocQuad(grid: LumaGrid, aspect: number): DocQuadResult | undefined {
  const { width: w, height: h } = grid;
  if (w < 16 || h < 16) return undefined;
  const grads = gradients(grid);
  const limit = edgeThreshold(grads.mag);
  const lines = houghLines(w, h, grads, limit);
  // θ is the normal's angle: near π/2 the line itself is near horizontal.
  const near = (l: Line) => Math.abs(l.theta - Math.PI / 2) <= Math.PI / 4;
  const H = lines.filter(near).slice(0, PER_FAMILY);
  const V = lines.filter((l) => !near(l)).slice(0, PER_FAMILY);
  const target = Math.max(aspect, 1 / aspect);
  const margin = 0.02 * Math.max(w, h);
  let best: DocQuadResult | undefined;
  for (let i = 0; i < H.length; i += 1)
    for (let j = i + 1; j < H.length; j += 1)
      for (let k = 0; k < V.length; k += 1)
        for (let l = k + 1; l < V.length; l += 1) {
          const h1 = H[i];
          const h2 = H[j];
          const v1 = V[k];
          const v2 = V[l];
          if (!h1 || !h2 || !v1 || !v2) continue;
          const pts: XY[] = [];
          for (const [a, b] of [
            [h1, v1],
            [h1, v2],
            [h2, v2],
            [h2, v1],
          ] as const) {
            const p = intersect(a, b);
            if (p) pts.push(p);
          }
          if (pts.length < 4) continue;
          if (pts.some(([x, y]) => x < -margin || y < -margin || x > w + margin || y > h + margin))
            continue;
          const quad = orderCorners(pts);
          const area = convexArea(quad);
          if (area === undefined || area < MIN_AREA_SHARE * w * h) continue;
          const a = rectifiedAspect(quad, w, h);
          const err = Math.abs(Math.log(Math.max(a, 1 / a) / target));
          const score =
            support(quad, w, grads.mag, limit) * (0.5 + 0.5 * Math.exp(-err / ASPECT_TOLERANCE));
          if (!best || score > best.confidence) best = { quad, confidence: score };
        }
  return best;
}

/** Where the corners start when detection is unsure: the card's shape, centred, 80 % wide. */
export function insetQuad(w: number, h: number, aspect: number): Quad {
  const a = w >= h ? Math.max(aspect, 1 / aspect) : Math.min(aspect, 1 / aspect);
  let qw = 0.8 * w;
  let qh = qw / a;
  if (qh > 0.8 * h) {
    qh = 0.8 * h;
    qw = qh * a;
  }
  const x0 = (w - qw) / 2;
  const y0 = (h - qh) / 2;
  return [
    [x0, y0],
    [x0 + qw, y0],
    [x0 + qw, y0 + qh],
    [x0, y0 + qh],
  ];
}
