import type { Size } from '../geometry';
import { DOC_QUAD_MIN_CONFIDENCE, findDocQuad } from '../scan/docQuad';
import type { LumaGrid } from '../scan/luma';
import {
  applyHomography,
  rectToQuad,
  rectifiedAspect,
  sideAspect,
  type Homography,
  type Quad,
  type XY,
} from '../scan/perspective';
import { MARK_RADIUS_MM, type MarkLayout } from './marks';

/**
 * CAL-2 / VER-2 (plan §5.12–5.13): one photographed or scanned side of the calibration sheet,
 * measured in PAPER millimetres. The paper's own edges are the reference: a phone photo is mapped
 * onto the nominal paper rectangle through its four corners, so camera distance and a crooked shot
 * drop out. A flatbed scan with a white lid shows no paper edge; then the whole image is taken as
 * the page (the scanner's origin), and the result says so.
 */
export type CaptureFailure = 'paperTilted' | 'marksNotFound';

export class CaptureError extends Error {
  readonly failure: CaptureFailure;
  constructor(failure: CaptureFailure) {
    super(failure);
    this.name = 'CaptureError';
    this.failure = failure;
  }
}

export interface SideMeasurement {
  /** The four marks' centres (layout order), in mm from the paper's top-left corner. */
  readonly marks: readonly [XY, XY, XY, XY];
  readonly edges: 'detected' | 'assumed';
  readonly tiltDeg: number;
}

/** Analysis resolution of the marks image (the outline uses `DOC_QUAD_MAX_SIDE`). */
export const MARKS_MAX_SIDE = 2048;

/** Worker-safe result: errors do not survive the message boundary as classes. */
export type SideCapture = { readonly side: SideMeasurement } | { readonly failure: CaptureFailure };

/** Beyond this the photo is too oblique to trust: "hold the phone flat above the sheet". */
export const MAX_TILT_DEG = 10;
const PAPER_ASPECT_TOLERANCE = 0.06;
const MIN_PAPER_SHARE = 0.25;
/** Each mark is looked for within this distance of where it should be. */
const SEARCH_MM = 7;
const SAMPLES_PER_MM = 8;
const MIN_CONTRAST = 40;
const TYPICAL_FOCAL = 0.8;

function bilinear(grid: LumaGrid, x: number, y: number): number | undefined {
  const { width: w, height: h, data } = grid;
  // Pixel-edge coordinates in; pixel centres sit at i + 0.5.
  const fx = x - 0.5;
  const fy = y - 0.5;
  if (!(fx >= 0 && fy >= 0 && fx <= w - 1 && fy <= h - 1)) return undefined;
  const x0 = Math.min(w - 2, Math.floor(fx));
  const y0 = Math.min(h - 2, Math.floor(fy));
  const ax = fx - x0;
  const ay = fy - y0;
  const p = y0 * w + x0;
  const top = (data[p] ?? 0) * (1 - ax) + (data[p + 1] ?? 0) * ax;
  const bottom = (data[p + w] ?? 0) * (1 - ax) + (data[p + w + 1] ?? 0) * ax;
  return top * (1 - ay) + bottom * ay;
}

/**
 * Angle between the paper and the image plane, from the homography (paper mm → image px) with a
 * typical phone focal length and the principal point at the centre.
 */
export function tiltDegrees(h: Homography, width: number, height: number): number {
  const f = TYPICAL_FOCAL * Math.max(width, height);
  const u0 = width / 2;
  const v0 = height / 2;
  const column = (i: number): [number, number, number] => {
    const c = h[6 + i] ?? 0;
    return [((h[i] ?? 0) - u0 * c) / f, ((h[3 + i] ?? 0) - v0 * c) / f, c];
  };
  const unit = (v: [number, number, number]) => {
    const n = Math.hypot(...v);
    return v.map((x) => x / n) as [number, number, number];
  };
  const [a1, a2, a3] = unit(column(0));
  const [b1, b2, b3] = unit(column(1));
  const n: [number, number, number] = [a2 * b3 - a3 * b2, a3 * b1 - a1 * b3, a1 * b2 - a2 * b1];
  const nz = Math.abs(n[2]) / Math.hypot(...n);
  return (Math.acos(Math.min(1, nz)) * 180) / Math.PI;
}

function shoelace(q: Quad): number {
  let s = 0;
  for (let i = 0; i < 4; i += 1) {
    const [x0, y0] = q[i] ?? [0, 0];
    const [x1, y1] = q[(i + 1) % 4] ?? [0, 0];
    s += x0 * y1 - x1 * y0;
  }
  return Math.abs(s) / 2;
}

interface Line {
  readonly p: XY;
  readonly d: XY;
}

/** Total-least-squares line through the points. */
function fitLine(points: readonly XY[]): Line {
  const n = points.length;
  const mx = points.reduce((s, [x]) => s + x, 0) / n;
  const my = points.reduce((s, [, y]) => s + y, 0) / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const [x, y] of points) {
    sxx += (x - mx) ** 2;
    sxy += (x - mx) * (y - my);
    syy += (y - my) ** 2;
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { p: [mx, my], d: [Math.cos(angle), Math.sin(angle)] };
}

function intersect(a: Line, b: Line): XY | undefined {
  const det = a.d[0] * b.d[1] - a.d[1] * b.d[0];
  if (Math.abs(det) < 1e-9) return undefined;
  const t = ((b.p[0] - a.p[0]) * b.d[1] - (b.p[1] - a.p[1]) * b.d[0]) / det;
  return [a.p[0] + t * a.d[0], a.p[1] + t * a.d[1]];
}

const EDGE_SAMPLES = 48;
const EDGE_STEP_PX = 0.5;

/**
 * The outline from the small image is good to about one small pixel (~1 mm on the page). Each edge
 * is re-found in `large`: the steepest step across the edge at many points along it (sub-pixel by
 * a parabola), then a line through them with stragglers (a ruler tick, a shadow) dropped.
 */
function refineQuad(large: LumaGrid, quad: Quad, reach: number): Quad | undefined {
  const lines: Line[] = [];
  for (let e = 0; e < 4; e += 1) {
    const [ax, ay] = quad[e] ?? [0, 0];
    const [bx, by] = quad[(e + 1) % 4] ?? [0, 0];
    const len = Math.hypot(bx - ax, by - ay);
    const nx = (by - ay) / len;
    const ny = -(bx - ax) / len;
    const steps = Math.ceil(reach / EDGE_STEP_PX);
    const points: XY[] = [];
    for (let k = 0; k < EDGE_SAMPLES; k += 1) {
      const t = 0.1 + (0.8 * (k + 0.5)) / EDGE_SAMPLES;
      const cx = ax + t * (bx - ax);
      const cy = ay + t * (by - ay);
      const profile: number[] = [];
      for (let i = -steps; i <= steps; i += 1) {
        const v = bilinear(large, cx + nx * i * EDGE_STEP_PX, cy + ny * i * EDGE_STEP_PX);
        if (v === undefined) break;
        profile.push(v);
      }
      if (profile.length !== 2 * steps + 1) continue;
      let best = 1;
      let bestStep = 0;
      for (let i = 1; i < profile.length - 1; i += 1) {
        const g = Math.abs((profile[i + 1] ?? 0) - (profile[i - 1] ?? 0));
        if (g > bestStep) {
          bestStep = g;
          best = i;
        }
      }
      if (bestStep < MIN_CONTRAST / 2) continue;
      const g = (i: number) => Math.abs((profile[i + 1] ?? 0) - (profile[i - 1] ?? 0));
      const gm = best > 1 ? g(best - 1) : bestStep;
      const gp = best < profile.length - 2 ? g(best + 1) : bestStep;
      const denom = gm - 2 * bestStep + gp;
      const offset = denom < 0 ? (0.5 * (gm - gp)) / denom : 0;
      const along = (best + offset - steps) * EDGE_STEP_PX;
      points.push([cx + nx * along, cy + ny * along]);
    }
    if (points.length < EDGE_SAMPLES / 3) return undefined;
    let line = fitLine(points);
    const residual = ([x, y]: XY) =>
      Math.abs((x - line.p[0]) * line.d[1] - (y - line.p[1]) * line.d[0]);
    const kept = points.filter((q) => residual(q) <= 1.5);
    if (kept.length >= EDGE_SAMPLES / 3) line = fitLine(kept);
    lines.push(line);
  }
  const corners = [3, 0, 1, 2].map((prev, i) => {
    const a = lines[prev];
    const b = lines[i];
    return a && b ? intersect(a, b) : undefined;
  });
  const [a, b, c, d] = corners;
  return a && b && c && d ? [a, b, c, d] : undefined;
}

/** The paper's corners in `large` pixel-edge coordinates, top-left of the paper first. */
function paperQuad(
  small: LumaGrid,
  large: LumaGrid,
  paper: Size,
): { quad: Quad; edges: 'detected' | 'assumed' } {
  const aspect = paper.width / paper.height;
  const { width: W, height: H } = large;
  let quad: Quad = [
    [0, 0],
    [W, 0],
    [W, H],
    [0, H],
  ];
  let edges: 'detected' | 'assumed' = 'assumed';
  const found = findDocQuad(small, aspect);
  if (found && found.confidence >= DOC_QUAD_MIN_CONFIDENCE) {
    const k = W / small.width;
    const [a, b, c, d] = found.quad.map(([x, y]) => [(x + 0.5) * k, (y + 0.5) * k] as const);
    if (a && b && c && d) {
      const candidate: Quad = [a, b, c, d];
      const r = rectifiedAspect(candidate, W, H);
      const err = Math.abs(Math.log(Math.max(r, 1 / r) / Math.max(aspect, 1 / aspect)));
      // The printed frame is a rectangle too: only the paper's shape and size count as paper.
      if (err <= PAPER_ASPECT_TOLERANCE && shoelace(candidate) >= MIN_PAPER_SHARE * W * H) {
        const refined = refineQuad(large, candidate, 2 * k + 2);
        if (refined) {
          quad = refined;
          edges = 'detected';
        }
      }
    }
  }
  // A portrait sheet photographed sideways: its short side is the quad's short side.
  if (sideAspect(quad) > 1 !== aspect > 1) quad = [quad[3], quad[0], quad[1], quad[2]];
  return { quad, edges };
}

/** The dark round blob nearest `center` (paper mm), or undefined when there is none. */
function locateMark(grid: LumaGrid, h: Homography, [cx, cy]: XY): XY | undefined {
  const n = 2 * SEARCH_MM * SAMPLES_PER_MM + 1;
  const v = new Float32Array(n * n);
  for (let j = 0; j < n; j += 1)
    for (let i = 0; i < n; i += 1) {
      const [x, y] = applyHomography(
        h,
        cx - SEARCH_MM + i / SAMPLES_PER_MM,
        cy - SEARCH_MM + j / SAMPLES_PER_MM,
      );
      const value = bilinear(grid, x, y);
      if (value === undefined) return undefined;
      v[j * n + i] = value;
    }
  const sorted = Float32Array.from(v).sort();
  const lo = sorted[Math.floor(0.05 * sorted.length)] ?? 0;
  const hi = sorted[Math.floor(0.95 * sorted.length)] ?? 0;
  if (hi - lo < MIN_CONTRAST) return undefined;
  const thr = (lo + hi) / 2;
  const area = Math.PI * (MARK_RADIUS_MM * SAMPLES_PER_MM) ** 2;
  const seen = new Uint8Array(n * n);
  const mid = (n - 1) / 2;
  let best: { x: number; y: number; d: number } | undefined;
  for (let start = 0; start < n * n; start += 1) {
    if (seen[start] || (v[start] ?? 255) >= thr) continue;
    seen[start] = 1;
    const stack = [start];
    let count = 0;
    let sw = 0;
    let sx = 0;
    let sy = 0;
    while (stack.length > 0) {
      const p = stack.pop() ?? 0;
      const i = p % n;
      const j = (p - i) / n;
      const w = thr - (v[p] ?? thr);
      count += 1;
      sw += w;
      sx += w * i;
      sy += w * j;
      for (const q of [i > 0 ? p - 1 : -1, i < n - 1 ? p + 1 : -1, p - n, p + n]) {
        if (q < 0 || q >= n * n || seen[q] || (v[q] ?? 255) >= thr) continue;
        seen[q] = 1;
        stack.push(q);
      }
    }
    // A printed line or text is not a 4 mm dot.
    if (count < 0.4 * area || count > 2.2 * area || sw <= 0) continue;
    const x = sx / sw;
    const y = sy / sw;
    const d = Math.hypot(x - mid, y - mid);
    if (!best || d < best.d) best = { x, y, d };
  }
  return (
    best && [cx - SEARCH_MM + best.x / SAMPLES_PER_MM, cy - SEARCH_MM + best.y / SAMPLES_PER_MM]
  );
}

/**
 * Measures one side. `small`: luma at ≤ 512 px (paper outline); `large`: luma at full analysis
 * resolution (marks). `layout`: where this side printed its marks. Throws `CaptureError`.
 */
export function measureSide(
  small: LumaGrid,
  large: LumaGrid,
  paper: Size,
  layout: MarkLayout,
): SideMeasurement {
  const { quad, edges } = paperQuad(small, large, paper);
  const h = rectToQuad(paper.width, paper.height, quad);
  if (!h) throw new CaptureError('marksNotFound');
  const tiltDeg = edges === 'detected' ? tiltDegrees(h, large.width, large.height) : 0;
  if (tiltDeg > MAX_TILT_DEG) throw new CaptureError('paperTilted');
  const targets = [...layout.marks, layout.orient];
  // Upright first, then upside down: only the true way up shows the orientation dot.
  for (const turned of [false, true]) {
    const map = ([x, y]: XY): XY => (turned ? [paper.width - x, paper.height - y] : [x, y]);
    const found = targets.map((p) => locateMark(large, h, map(p)));
    const [a, b, c, d, o] = found;
    if (a && b && c && d && o) {
      return { marks: [map(a), map(b), map(c), map(d)], edges, tiltDeg };
    }
  }
  throw new CaptureError('marksNotFound');
}
