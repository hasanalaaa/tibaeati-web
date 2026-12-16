/**
 * Finds the cards on a flatbed scan: any number, any position, slightly rotated, on a light lid
 * or a dark open lid. Pure pixel maths so it runs in the render worker and in Vitest.
 *
 * Steps: background colour from the page border → foreground = pixels that differ from it or sit
 * on an edge (catches white cards by their faint shadow) → close small gaps → fill holes →
 * connected components → convex hull → minimum-area rectangle (rotating calipers). Pieces that
 * measure two or three standard cards side by side are split.
 */

import { fitLid, lidRow } from './illumination';

/** Engine version (plan F6): reports and anything persisted from detection carry it. */
export const CARDS_ENGINE = 'cards@2';

export interface RotatedRect {
  /** Centre in pixels. */
  readonly cx: number;
  readonly cy: number;
  /** Size in pixels along the rectangle's own axes. */
  readonly width: number;
  readonly height: number;
  /** Rotation of the width axis from +x, radians, in (−π/4, π/4]. */
  readonly angle: number;
}

export interface DetectedCard {
  readonly rect: RotatedRect;
  /** Hull area / rectangle area: ~0.99 for a card (rounded corners), lower for odd shapes. */
  readonly rectangularity: number;
}

export interface StandardSize {
  readonly id: 'unified' | 'housing';
  readonly widthMM: number;
  readonly heightMM: number;
}

/** The card kinds the app prints (domain/templates LOCKED_TEMPLATES). */
export const STANDARD_SIZES: readonly StandardSize[] = [
  { id: 'unified', widthMM: 85.6, heightMM: 53.98 },
  { id: 'housing', widthMM: 90, heightMM: 60 },
];

/** Least colour step from the lid that counts as an object, in levels. */
const DIFF_THRESHOLD = 30;
/** Least Sobel magnitude (on lightly smoothed luma) that counts as an edge. */
const EDGE_THRESHOLD = 40;
/** Thresholds rise with the lid noise: this many lid sigmas, or this many median lid gradients. */
const COLOR_SIGMAS = 5;
const EDGE_MEDIANS = 6;
const LID_SAMPLE_MM = 2;
const CLOSE_MM = 1.2;
const MIN_SIDE_MM = 15;
const MIN_RECTANGULARITY = 0.8;

type Point = readonly [number, number];

function median(hist: Uint32Array, count: number): number {
  let seen = 0;
  for (let v = 0; v < 256; v += 1) {
    seen += hist[v] ?? 0;
    if (seen * 2 >= count) return v;
  }
  return 255;
}

/** Median colour of a band along the page border (the scanner lid). */
export function backgroundColor(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): readonly [number, number, number] {
  const band = Math.max(2, Math.round(Math.min(width, height) * 0.015));
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);
  let count = 0;
  for (let y = 0; y < height; y += 1) {
    const edgeRow = y < band || y >= height - band;
    for (let x = 0; x < width; x += 1) {
      // Skip the interior of the row (only when there is one, or x would loop back).
      if (!edgeRow && x === band && width - band > band) x = width - band;
      const i = (y * width + x) * 4;
      const vr = rgba[i] ?? 0;
      const vg = rgba[i + 1] ?? 0;
      const vb = rgba[i + 2] ?? 0;
      r[vr] = (r[vr] ?? 0) + 1;
      g[vg] = (g[vg] ?? 0) + 1;
      b[vb] = (b[vb] ?? 0) + 1;
      count += 1;
    }
  }
  return [median(r, count), median(g, count), median(b, count)];
}

/** 3×3 binomial blur ([1 2 1] each way), edges clamped. */
function smooth(src: Float32Array, width: number, height: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const l = src[row + Math.max(0, x - 1)] ?? 0;
      const r = src[row + Math.min(width - 1, x + 1)] ?? 0;
      tmp[row + x] = (l + 2 * (src[row + x] ?? 0) + r) / 4;
    }
  }
  for (let y = 0; y < height; y += 1) {
    const up = Math.max(0, y - 1) * width;
    const down = Math.min(height - 1, y + 1) * width;
    for (let x = 0; x < width; x += 1)
      out[y * width + x] =
        ((tmp[up + x] ?? 0) + 2 * (tmp[y * width + x] ?? 0) + (tmp[down + x] ?? 0)) / 4;
  }
  return out;
}

const sobelAt = (luma: Float32Array, width: number, p: number) => {
  const top = p - width;
  const bottom = p + width;
  const tl = luma[top - 1] ?? 0;
  const tr = luma[top + 1] ?? 0;
  const bl = luma[bottom - 1] ?? 0;
  const br = luma[bottom + 1] ?? 0;
  const gx = tr + 2 * (luma[p + 1] ?? 0) + br - tl - 2 * (luma[p - 1] ?? 0) - bl;
  const gy = bl + 2 * (luma[bottom] ?? 0) + br - tl - 2 * (luma[top] ?? 0) - tr;
  return Math.abs(gx) + Math.abs(gy);
};

/**
 * Binary mask of pixels that belong to something lying on the glass (cards@2 Stage A): colour
 * away from the fitted lid surface, or an edge in smoothed luma. Both thresholds rise with the
 * lid's own noise.
 */
function foreground(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  pxPerMM: number,
): Uint8Array {
  const seed = backgroundColor(rgba, width, height);
  const step = Math.max(2, Math.round(LID_SAMPLE_MM * pxPerMM));
  const lid = fitLid(rgba, width, height, step, seed, DIFF_THRESHOLD);
  const colorLimit = Math.max(DIFF_THRESHOLD, COLOR_SIGMAS * lid.sigma);
  const n = width * height;
  const raw = new Float32Array(n);
  const mask = new Uint8Array(n);
  const expected: [Float32Array, Float32Array, Float32Array] = [
    new Float32Array(width),
    new Float32Array(width),
    new Float32Array(width),
  ];
  for (let y = 0; y < height; y += 1) {
    lidRow(lid, y, width, height, expected);
    const [er, eg, eb] = expected;
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      const i = p * 4;
      const r = rgba[i] ?? 0;
      const g = rgba[i + 1] ?? 0;
      const b = rgba[i + 2] ?? 0;
      raw[p] = 0.299 * r + 0.587 * g + 0.114 * b;
      const d = Math.max(
        Math.abs(r - (er[x] ?? 0)),
        Math.abs(g - (eg[x] ?? 0)),
        Math.abs(b - (eb[x] ?? 0)),
      );
      if (d > colorLimit) mask[p] = 1;
    }
  }
  // Sobel magnitude: a white card on a white lid shows only as a thin shadow line. Smoothing
  // first and scaling the threshold to the lid's own gradients keeps scanner grain quiet.
  const luma = smooth(raw, width, height);
  const lidGradients = Float64Array.from(
    lid.lidSamples.filter((p) => {
      const x = p % width;
      return x > 0 && x < width - 1 && p >= width && p < n - width;
    }),
    (p) => sobelAt(luma, width, p),
  ).sort();
  const edgeLimit = Math.max(
    EDGE_THRESHOLD,
    EDGE_MEDIANS * (lidGradients[Math.floor(lidGradients.length / 2)] ?? 0),
  );
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const p = y * width + x;
      if (!mask[p] && sobelAt(luma, width, p) > edgeLimit) mask[p] = 1;
    }
  }
  return mask;
}

/** Square dilation (any = true) or erosion (any = false) with radius r; separable, O(n). */
function morph(src: Uint8Array, width: number, height: number, r: number, any: boolean) {
  const tmp = new Uint8Array(src.length);
  const out = new Uint8Array(src.length);
  // Outside the image counts as background for dilation and foreground for erosion, so a
  // closing never eats objects that touch the border.
  const outside = any ? 0 : 1;
  const pass = (
    from: Uint8Array,
    to: Uint8Array,
    len: number,
    lines: number,
    horizontal: boolean,
  ) => {
    // Dilation needs a 1 in the window, erosion a 0 to clear it. Remember the
    // last such pixel instead of looking up the outgoing and incoming pixel each time.
    const target = 1 - outside;
    const stride = horizontal ? 1 : width;
    for (let line = 0; line < lines; line += 1) {
      const start = horizontal ? line * width : line;
      let latest = -r - 1;
      for (let i = 0; i < r && i < len; i += 1) if (from[start + i * stride] === target) latest = i;
      for (let i = 0, p = start; i < len; i += 1, p += stride) {
        if (i + r < len && from[p + r * stride] === target) latest = i + r;
        to[p] = latest >= i - r ? target : outside;
      }
    }
  };
  pass(src, tmp, width, height, true);
  pass(tmp, out, height, width, false);
  return out;
}

/** Everything not reachable from the border through background becomes foreground. */
function fillHoles(mask: Uint8Array, width: number, height: number): Uint8Array {
  const filled = new Uint8Array(mask.length).fill(1);
  const queue = new Int32Array(mask.length);
  let head = 0;
  let tail = 0;
  const push = (p: number) => {
    if (mask[p] || !filled[p]) return;
    filled[p] = 0;
    queue[tail++] = p;
  };
  for (let x = 0; x < width; x += 1) {
    push(x);
    push((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    push(y * width);
    push(y * width + width - 1);
  }
  while (head < tail) {
    const p = queue[head++] ?? 0;
    const x = p % width;
    if (x > 0) push(p - 1);
    if (x < width - 1) push(p + 1);
    if (p >= width) push(p - width);
    if (p < mask.length - width) push(p + width);
  }
  return filled;
}

/** Boundary pixels of each 4-connected component. */
function componentBoundaries(mask: Uint8Array, width: number, height: number): Point[][] {
  const seen = new Uint8Array(mask.length);
  const queue = new Int32Array(mask.length);
  const found: Point[][] = [];
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || seen[start]) continue;
    const boundary: Point[] = [];
    let head = 0;
    let tail = 0;
    seen[start] = 1;
    queue[tail++] = start;
    while (head < tail) {
      const p = queue[head++] ?? 0;
      const x = p % width;
      const y = (p - x) / width;
      /** Queues a foreground neighbour; true when the neighbour is background (p is on the edge). */
      const outside = (q: number, inside: boolean) => {
        if (!inside || !mask[q]) return true;
        if (!seen[q]) {
          seen[q] = 1;
          queue[tail++] = q;
        }
        return false;
      };
      // Every neighbour must be visited, so no short-circuit on the first edge hit.
      let edge = outside(p - 1, x > 0);
      edge = outside(p + 1, x < width - 1) || edge;
      edge = outside(p - width, y > 0) || edge;
      edge = outside(p + width, y < height - 1) || edge;
      if (edge) boundary.push([x, y]);
    }
    found.push(boundary);
  }
  return found;
}

/** Point i of a closed polygon, indices wrapping both ways. */
const pt = (list: readonly Point[], i: number): Point =>
  list[(i + list.length) % list.length] ?? [0, 0];

const cross = (o: Point, a: Point, b: Point) =>
  (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** Convex hull (Andrew's monotone chain), no repeated end point. */
export function convexHull(points: readonly Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (sorted.length < 3) return sorted;
  const chain = (list: readonly Point[]) => {
    const out: Point[] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(pt(out, -2), pt(out, -1), p) <= 0) out.pop();
      out.push(p);
    }
    return out;
  };
  const lower = chain(sorted);
  const upper = chain([...sorted].reverse());
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

export function polygonArea(points: readonly Point[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = pt(points, i);
    const b = pt(points, i + 1);
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) / 2;
}

/** Puts the angle in (−π/4, π/4] by swapping the sides, so a deskew is never more than 45°. */
export function normalizeRect(rect: RotatedRect): RotatedRect {
  let { width, height, angle } = rect;
  while (angle > Math.PI / 4) {
    angle -= Math.PI / 2;
    [width, height] = [height, width];
  }
  while (angle <= -Math.PI / 4) {
    angle += Math.PI / 2;
    [width, height] = [height, width];
  }
  return { cx: rect.cx, cy: rect.cy, width, height, angle };
}

/** Smallest rectangle around a convex hull: one side always lies on a hull edge. */
export function minAreaRect(hull: readonly Point[]): RotatedRect {
  let best: RotatedRect = {
    cx: hull[0]?.[0] ?? 0,
    cy: hull[0]?.[1] ?? 0,
    width: 0,
    height: 0,
    angle: 0,
  };
  let bestArea = Number.POSITIVE_INFINITY;
  for (let i = 0; i < hull.length; i += 1) {
    const a = pt(hull, i);
    const b = pt(hull, i + 1);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len === 0) continue;
    const ux = (b[0] - a[0]) / len;
    const uy = (b[1] - a[1]) / len;
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const [x, y] of hull) {
      const u = x * ux + y * uy;
      const v = -x * uy + y * ux;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const area = (maxU - minU) * (maxV - minV);
    if (area < bestArea) {
      bestArea = area;
      const cu = (minU + maxU) / 2;
      const cv = (minV + maxV) / 2;
      best = {
        cx: cu * ux - cv * uy,
        cy: cu * uy + cv * ux,
        width: maxU - minU,
        height: maxV - minV,
        angle: Math.atan2(uy, ux),
      };
    }
  }
  return normalizeRect(best);
}

/** Corners: top-left, top-right, bottom-right, bottom-left in the rectangle's own frame. */
export function rectCorners(r: RotatedRect): Point[] {
  const c = Math.cos(r.angle);
  const s = Math.sin(r.angle);
  const hw = r.width / 2;
  const hh = r.height / 2;
  const local: readonly Point[] = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ];
  return local.map(([u, v]) => [r.cx + u * c - v * s, r.cy + u * s + v * c] as const);
}

/**
 * The rotated rectangle that best fits four corners given in order around the shape (as a user
 * leaves them after dragging). A flatbed has no perspective, so a card is always a rectangle:
 * centre = mean corner, sides = mean of opposite edges, angle = mean direction of the four edges.
 * ponytail: phone photos (DOCSCAN) need a homography instead; add it with that feature.
 */
export function quadToRect(corners: readonly [Point, Point, Point, Point]): RotatedRect {
  const [a, b, c, d] = corners;
  const cx = (a[0] + b[0] + c[0] + d[0]) / 4;
  const cy = (a[1] + b[1] + c[1] + d[1]) / 4;
  // Top and bottom edges point along the width axis; left and right edges, turned back a quarter,
  // do too. Summing the vectors weights each edge by its length.
  const ux = b[0] - a[0] + (c[0] - d[0]) + (d[1] - a[1]) + (c[1] - b[1]);
  const uy = b[1] - a[1] + (c[1] - d[1]) - (d[0] - a[0]) - (c[0] - b[0]);
  const dist = (p: Point, q: Point) => Math.hypot(q[0] - p[0], q[1] - p[1]);
  return normalizeRect({
    cx,
    cy,
    width: (dist(a, b) + dist(d, c)) / 2,
    height: (dist(a, d) + dist(b, c)) / 2,
    angle: Math.atan2(uy, ux),
  });
}

const near = (value: number, target: number) =>
  Math.abs(value - target) <= Math.max(2, target * 0.04);

/** EDIT-CROP: a lone card filling more of the picture than this is already cropped well enough. */
const CROP_MAX_PAGE_SHARE = 0.7;
/** Below this the outline is not clean enough to cut without asking for corners. */
const CROP_MIN_RECTANGULARITY = 0.9;

/**
 * The card to crop a picked picture to: only when exactly one clean card of a standard size was
 * found and it leaves real margin around it (a scan of the whole glass). The size test keeps a
 * card design with a box drawn on it (a photo frame) from being taken for a scan.
 */
export function loneCardToCrop(
  cards: readonly DetectedCard[],
  page: { readonly widthMM: number; readonly heightMM: number; readonly pxPerMM: number },
): RotatedRect | undefined {
  const [only, ...rest] = cards;
  if (!only || rest.length > 0 || only.rectangularity < CROP_MIN_RECTANGULARITY) return undefined;
  const { width, height } = only.rect;
  const k = page.pxPerMM;
  if (!matchStandardSize(width / k, height / k)) return undefined;
  const pageAreaPx = page.widthMM * k * page.heightMM * k;
  return width * height <= CROP_MAX_PAGE_SHARE * pageAreaPx ? only.rect : undefined;
}

/** The standard card size a measured rectangle matches (either orientation), if any. */
export function matchStandardSize(widthMM: number, heightMM: number): StandardSize | undefined {
  const long = Math.max(widthMM, heightMM);
  const short = Math.min(widthMM, heightMM);
  return STANDARD_SIZES.find((s) => near(long, s.widthMM) && near(short, s.heightMM));
}

/**
 * Two or three cards touching along a side merge into one piece. When a piece measures exactly
 * k standard cards in a row or a column, it is cut into k cards.
 */
export function splitTouching(rect: RotatedRect, pxPerMM: number): RotatedRect[] {
  const w = rect.width / pxPerMM;
  const h = rect.height / pxPerMM;
  const c = Math.cos(rect.angle);
  const sn = Math.sin(rect.angle);
  for (const s of STANDARD_SIZES) {
    for (const [cardW, cardH] of [
      [s.widthMM, s.heightMM],
      [s.heightMM, s.widthMM],
    ] as const) {
      for (const k of [2, 3]) {
        const alongWidth = near(w, k * cardW) && near(h, cardH);
        const alongHeight = near(h, k * cardH) && near(w, cardW);
        if (!alongWidth && !alongHeight) continue;
        return Array.from({ length: k }, (_, i) => {
          const step = alongWidth ? rect.width / k : rect.height / k;
          const offset = (i - (k - 1) / 2) * step;
          const [du, dv] = alongWidth ? [offset, 0] : [0, offset];
          return {
            cx: rect.cx + du * c - dv * sn,
            cy: rect.cy + du * sn + dv * c,
            width: alongWidth ? step : rect.width,
            height: alongWidth ? rect.height : step,
            angle: rect.angle,
          };
        });
      }
    }
  }
  return [rect];
}

/** Rows top to bottom (a row is anything within half a card height), then left to right. */
function readingOrder(cards: DetectedCard[]): DetectedCard[] {
  const rows: DetectedCard[][] = [];
  for (const card of [...cards].sort((a, b) => a.rect.cy - b.rect.cy)) {
    const row = rows.at(-1);
    const first = row?.[0];
    if (row && first && Math.abs(card.rect.cy - first.rect.cy) < first.rect.height / 2)
      row.push(card);
    else rows.push([card]);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.rect.cx - b.rect.cx));
}

/** Rounded card corners (ID-1: 3.18 mm) are not on the side lines; their points are skipped. */
const CORNER_SKIP_MM = 4;
const LINE_ROUNDS = 4;

/** `a + b·t` through (t, d) pairs by least squares, trimming points far off the line. */
function trimmedLine(ts: readonly number[], ds: readonly number[]): [number, number] | undefined {
  let keep = ts.map(() => true);
  let line: [number, number] | undefined;
  for (let round = 0; round < LINE_ROUNDS; round += 1) {
    let n = 0;
    let st = 0;
    let sd = 0;
    let stt = 0;
    let std = 0;
    ts.forEach((t, i) => {
      if (!keep[i]) return;
      const d = ds[i] ?? 0;
      n += 1;
      st += t;
      sd += d;
      stt += t * t;
      std += t * d;
    });
    const det = n * stt - st * st;
    if (n < 2 || det === 0) return line;
    const b = (n * std - st * sd) / det;
    line = [(sd - b * st) / n, b];
    const fit = line;
    const residuals = ts.map((t, i) => Math.abs((ds[i] ?? 0) - fit[0] - fit[1] * t));
    const sorted = residuals.filter((_, i) => keep[i]).sort((x, y) => x - y);
    const limit = Math.max(1, 2.5 * 1.4826 * (sorted[Math.floor(sorted.length / 2)] ?? 0));
    keep = residuals.map((r) => r <= limit);
  }
  return line;
}

/**
 * cards@2 Stage B, at overview resolution: each side of the rough rectangle refitted as a
 * straight line through the boundary points nearest to it, skipping the rounded corners and
 * trimming what sticks out (a dust speck or a fibre joined to the card). Undefined when a side
 * has too few points to trust; the rough rectangle then stands.
 * ponytail: plan §5.1-3 also wants a 300 dpi pass and inner/outer edge hypotheses (laminate
 * pouches); add when the owner corpus shows the overview fit is not enough.
 */
export function refineRect(
  boundary: readonly Point[],
  rough: RotatedRect,
  pxPerMM: number,
): RotatedRect | undefined {
  const c = Math.cos(rough.angle);
  const s = Math.sin(rough.angle);
  const hw = rough.width / 2;
  const hh = rough.height / 2;
  const skip = Math.min(CORNER_SKIP_MM * pxPerMM, 0.25 * Math.min(rough.width, rough.height));
  // Per side: position along it (t) and across it (d), in the rough rectangle's frame.
  const sides = [0, 1, 2, 3].map(() => ({ t: [] as number[], d: [] as number[] }));
  for (const [x, y] of boundary) {
    const u = (x - rough.cx) * c + (y - rough.cy) * s;
    const v = -(x - rough.cx) * s + (y - rough.cy) * c;
    const gaps = [Math.abs(v + hh), Math.abs(u - hw), Math.abs(v - hh), Math.abs(u + hw)];
    const side = gaps.indexOf(Math.min(...gaps));
    const horizontal = side % 2 === 0;
    const along = horizontal ? u : v;
    if (Math.abs(along) > (horizontal ? hw : hh) - skip) continue;
    sides[side]?.t.push(along);
    sides[side]?.d.push(horizontal ? v : u);
  }
  const lines: [number, number][] = [];
  for (const [i, side] of sides.entries()) {
    const length = i % 2 === 0 ? rough.width : rough.height;
    if (side.t.length < Math.max(10, 0.3 * (length - 2 * skip))) return undefined;
    const line = trimmedLine(side.t, side.d);
    if (!line) return undefined;
    // Boundary pixel centres sit half a pixel inside the object.
    const out = i === 0 || i === 3 ? -0.5 : 0.5;
    lines.push([line[0] + out, line[1]]);
  }
  const [top, right, bottom, left] = lines;
  if (!top || !right || !bottom || !left) return undefined;
  // Top/bottom: v = a + b·u. Left/right: u = a + b·v.
  const meet = (h: [number, number], w: [number, number]): Point => {
    const u = (w[0] + w[1] * h[0]) / (1 - w[1] * h[1]);
    const v = h[0] + h[1] * u;
    return [rough.cx + u * c - v * s, rough.cy + u * s + v * c];
  };
  const refined = quadToRect([
    meet(top, left),
    meet(top, right),
    meet(bottom, right),
    meet(bottom, left),
  ]);
  // The fit lies inside the rough rectangle; anything bigger means the side lines went astray.
  const sameAxes = Math.abs(refined.angle - rough.angle) < Math.PI / 8;
  const [w, h] = sameAxes ? [refined.width, refined.height] : [refined.height, refined.width];
  if (
    w > rough.width + 2 ||
    h > rough.height + 2 ||
    w < rough.width * 0.85 ||
    h < rough.height * 0.85
  )
    return undefined;
  return refined;
}

/** Cards on an RGBA scan whose resolution is `pxPerMM`. Rectangles are in pixels. */
export function detectCards(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  pxPerMM: number,
): DetectedCard[] {
  const r = Math.max(1, Math.round(CLOSE_MM * pxPerMM));
  const mask = foreground(rgba, width, height, pxPerMM);
  const closed = morph(morph(mask, width, height, r, true), width, height, r, false);
  // The edge test also fires next to every edge: Sobel reaches 1 px out and the smoothing before
  // it 1 px more. Eroding that 2 px halo keeps measured sizes true.
  const filled = morph(fillHoles(closed, width, height), width, height, 2, false);
  const minSide = MIN_SIDE_MM * pxPerMM;
  const cards: DetectedCard[] = [];
  for (const boundary of componentBoundaries(filled, width, height)) {
    if (boundary.length < 8) continue;
    const hull = convexHull(boundary);
    const raw = minAreaRect(hull);
    // Pixel centres sit half a pixel inside the object on every side.
    const rect = refineRect(boundary, raw, pxPerMM) ?? {
      ...raw,
      width: raw.width + 1,
      height: raw.height + 1,
    };
    if (Math.min(rect.width, rect.height) < minSide) continue;
    // A piece covering almost the whole glass is a full page or the lid, not a card.
    if (rect.width * rect.height > 0.9 * width * height) continue;
    const rectangularity = polygonArea(hull) / Math.max(1, raw.width * raw.height);
    if (rectangularity < MIN_RECTANGULARITY) continue;
    for (const piece of splitTouching(rect, pxPerMM)) cards.push({ rect: piece, rectangularity });
  }
  return readingOrder(cards);
}

/**
 * Pairs fronts with backs scanned on another page. Turning a card over sideways mirrors its
 * position left to right ('x'); turning it top over bottom mirrors it up and down ('y'). Each
 * back goes to the nearest mirrored front, closest pairs first. Rectangles and the page size
 * must share one unit. Returns, for each front, the index of its back or −1.
 */
export function pairBacks(
  fronts: readonly RotatedRect[],
  backs: readonly RotatedRect[],
  page: { readonly width: number; readonly height: number },
  mirror: 'x' | 'y',
): number[] {
  const pairs: { f: number; b: number; d: number }[] = [];
  fronts.forEach((f, fi) => {
    backs.forEach((b, bi) => {
      const bx = mirror === 'x' ? page.width - b.cx : b.cx;
      const by = mirror === 'y' ? page.height - b.cy : b.cy;
      pairs.push({ f: fi, b: bi, d: Math.hypot(bx - f.cx, by - f.cy) });
    });
  });
  pairs.sort((a, b) => a.d - b.d);
  const result = fronts.map(() => -1);
  const used = new Set<number>();
  for (const { f, b } of pairs) {
    if (result[f] !== -1 || used.has(b)) continue;
    result[f] = b;
    used.add(b);
  }
  return result;
}
