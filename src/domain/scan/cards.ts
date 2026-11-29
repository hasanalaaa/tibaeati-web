/**
 * Finds the cards on a flatbed scan: any number, any position, slightly rotated, on a light lid
 * or a dark open lid. Pure pixel maths so it runs in the render worker and in Vitest.
 *
 * Steps: background colour from the page border → foreground = pixels that differ from it or sit
 * on an edge (catches white cards by their faint shadow) → close small gaps → fill holes →
 * connected components → convex hull → minimum-area rectangle (rotating calipers). Pieces that
 * measure two or three standard cards side by side are split.
 */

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

const DIFF_THRESHOLD = 30;
const EDGE_THRESHOLD = 48;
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

/** Binary mask of pixels that belong to something lying on the glass. */
function foreground(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const [br, bg, bb] = backgroundColor(rgba, width, height);
  const n = width * height;
  const luma = new Float32Array(n);
  const mask = new Uint8Array(n);
  for (let p = 0; p < n; p += 1) {
    const i = p * 4;
    const r = rgba[i] ?? 0;
    const g = rgba[i + 1] ?? 0;
    const b = rgba[i + 2] ?? 0;
    luma[p] = 0.299 * r + 0.587 * g + 0.114 * b;
    if (Math.max(Math.abs(r - br), Math.abs(g - bg), Math.abs(b - bb)) > DIFF_THRESHOLD)
      mask[p] = 1;
  }
  // Sobel magnitude: a white card on a white lid shows only as a thin shadow line.
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const p = y * width + x;
      if (mask[p]) continue;
      const a = (dx: number, dy: number) => luma[p + dy * width + dx] ?? 0;
      const gx = a(1, -1) + 2 * a(1, 0) + a(1, 1) - a(-1, -1) - 2 * a(-1, 0) - a(-1, 1);
      const gy = a(-1, 1) + 2 * a(0, 1) + a(1, 1) - a(-1, -1) - 2 * a(0, -1) - a(1, -1);
      if (Math.abs(gx) + Math.abs(gy) > EDGE_THRESHOLD) mask[p] = 1;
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
    for (let line = 0; line < lines; line += 1) {
      const index = (i: number) => (horizontal ? line * width + i : i * width + line);
      const at = (i: number) => (i < 0 || i >= len ? outside : (from[index(i)] ?? 0));
      let sum = 0;
      for (let i = -r; i <= r; i += 1) sum += at(i);
      for (let i = 0; i < len; i += 1) {
        to[index(i)] = any ? (sum > 0 ? 1 : 0) : sum === 2 * r + 1 ? 1 : 0;
        sum += at(i + r + 1) - at(i - r);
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

/** Cards on an RGBA scan whose resolution is `pxPerMM`. Rectangles are in pixels. */
export function detectCards(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  pxPerMM: number,
): DetectedCard[] {
  const r = Math.max(1, Math.round(CLOSE_MM * pxPerMM));
  const mask = foreground(rgba, width, height);
  const closed = morph(morph(mask, width, height, r, true), width, height, r, false);
  // The Sobel test also fires on the background pixel next to every edge; one erosion pass
  // takes that 1 px halo back off so measured sizes stay true.
  const filled = morph(fillHoles(closed, width, height), width, height, 1, false);
  const minSide = MIN_SIDE_MM * pxPerMM;
  const cards: DetectedCard[] = [];
  for (const boundary of componentBoundaries(filled, width, height)) {
    if (boundary.length < 8) continue;
    const hull = convexHull(boundary);
    const raw = minAreaRect(hull);
    // Pixel centres sit half a pixel inside the object on every side.
    const rect = { ...raw, width: raw.width + 1, height: raw.height + 1 };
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
