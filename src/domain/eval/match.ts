import type { Point } from '../geometry';

/** A labelled or detected card as four corners in millimetres on the page. */
export type Quad = readonly [Point, Point, Point, Point];

const cross = (o: Point, a: Point, b: Point): number =>
  (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

function area(poly: readonly Point[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if (a && b) sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

/** Counter-clockwise copy (Sutherland–Hodgman needs one orientation). */
function ccw(poly: readonly Point[]): Point[] {
  let sum = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if (a && b) sum += a.x * b.y - b.x * a.y;
  }
  return sum < 0 ? [...poly].reverse() : [...poly];
}

/** Intersection of two convex polygons (Sutherland–Hodgman). */
function clip(subject: readonly Point[], clipper: readonly Point[]): Point[] {
  let out = ccw(subject);
  const edges = ccw(clipper);
  for (let i = 0; i < edges.length && out.length > 0; i += 1) {
    const a = edges[i];
    const b = edges[(i + 1) % edges.length];
    if (!a || !b) continue;
    const input = out;
    out = [];
    for (let j = 0; j < input.length; j += 1) {
      const p = input[j];
      const q = input[(j + 1) % input.length];
      if (!p || !q) continue;
      const pIn = cross(a, b, p) >= 0;
      const qIn = cross(a, b, q) >= 0;
      if (pIn) out.push(p);
      if (pIn !== qIn) {
        const d = (q.x - p.x) * (b.y - a.y) - (q.y - p.y) * (b.x - a.x);
        const t = ((a.x - p.x) * (b.y - a.y) - (a.y - p.y) * (b.x - a.x)) / d;
        out.push({ x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y) });
      }
    }
  }
  return out;
}

export function quadIoU(a: Quad, b: Quad): number {
  const inter = area(clip(a, b));
  const union = area(a) + area(b) - inter;
  return union > 0 ? inter / union : 0;
}

/** §7: a detection matches a label when IoU ≥ 0.9. */
export const MATCH_IOU = 0.9;

export interface Match {
  readonly label: number;
  readonly detection: number;
  readonly iou: number;
}

/**
 * One-to-one matching at IoU ≥ 0.9. Above 0.5 a detection can overlap at most one of several
 * non-overlapping labels that much, so taking the best pairs first equals the Hungarian optimum.
 */
export function matchQuads(labels: readonly Quad[], detections: readonly Quad[]): Match[] {
  const pairs: Match[] = [];
  labels.forEach((l, label) => {
    detections.forEach((d, detection) => {
      const iou = quadIoU(l, d);
      if (iou >= MATCH_IOU) pairs.push({ label, detection, iou });
    });
  });
  pairs.sort((x, y) => y.iou - x.iou);
  const usedL = new Set<number>();
  const usedD = new Set<number>();
  const out: Match[] = [];
  for (const p of pairs) {
    if (usedL.has(p.label) || usedD.has(p.detection)) continue;
    usedL.add(p.label);
    usedD.add(p.detection);
    out.push(p);
  }
  return out;
}

/** Largest distance between corresponding corners, trying all four rotations of the order. */
export function cornerErrorMM(label: Quad, detection: Quad): number {
  let best = Number.POSITIVE_INFINITY;
  for (let shift = 0; shift < 4; shift += 1) {
    for (const order of [detection, [...detection].reverse() as unknown as Quad]) {
      let worst = 0;
      for (let i = 0; i < 4; i += 1) {
        const a = label[i];
        const b = order[(i + shift) % 4];
        if (a && b) worst = Math.max(worst, Math.hypot(a.x - b.x, a.y - b.y));
      }
      best = Math.min(best, worst);
    }
  }
  return best;
}

/** Angle between the long edges, degrees in [0, 90]. */
export function angleErrorDeg(label: Quad, detection: Quad): number {
  const longAngle = (q: Quad): number => {
    const [a, b, c] = q;
    const e1 = Math.hypot(b.x - a.x, b.y - a.y);
    const e2 = Math.hypot(c.x - b.x, c.y - b.y);
    const [p, r] = e1 >= e2 ? [a, b] : [b, c];
    return Math.atan2(r.y - p.y, r.x - p.x);
  };
  let d = Math.abs(longAngle(label) - longAngle(detection)) % Math.PI;
  if (d > Math.PI / 2) d = Math.PI - d;
  return (d * 180) / Math.PI;
}
