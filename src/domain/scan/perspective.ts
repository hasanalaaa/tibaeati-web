/**
 * DOCSCAN (plan §5.5): a card photographed at an angle is a quadrilateral; these map it back to a
 * flat rectangle. Pure maths: runs in the render worker and in Vitest.
 */
import { solveLinear } from './illumination';
import type { RgbaImage } from './resample';

export type XY = readonly [number, number];
/** Top-left, top-right, bottom-right, bottom-left. */
export type Quad = readonly [XY, XY, XY, XY];
/** Row-major 3 × 3, h[8] = 1. */
export type Homography = readonly number[];

/**
 * The homography taking the output rectangle (0,0)–(width,height) onto `quad` in the source: a
 * point (u, v) of the flat card lands at H·(u, v, 1). Undefined for a degenerate quad.
 */
export function rectToQuad(width: number, height: number, quad: Quad): Homography | undefined {
  const from: readonly XY[] = [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ];
  const a: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const [u, v] = from[i] ?? [0, 0];
    const [x, y] = quad[i] ?? [0, 0];
    a.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    b.push(x);
    a.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    b.push(y);
  }
  const h = solveLinear(a, b);
  return h?.every(Number.isFinite) ? [...h, 1] : undefined;
}

export function applyHomography(h: Homography, u: number, v: number): XY {
  const w = (h[6] ?? 0) * u + (h[7] ?? 0) * v + (h[8] ?? 1);
  return [
    ((h[0] ?? 0) * u + (h[1] ?? 0) * v + (h[2] ?? 0)) / w,
    ((h[3] ?? 0) * u + (h[4] ?? 0) * v + (h[5] ?? 0)) / w,
  ];
}

/** Phone main cameras: focal length ≈ 0.7–0.9 × the long side in pixels (26 mm equivalent). */
const TYPICAL_FOCAL = 0.8;
/**
 * Ultra-wide to 2× lenses. Outside this the estimate is noise: with one vanishing point nearly at
 * infinity (a tilt mostly about one axis) small corner errors swing it far.
 */
const MIN_FOCAL = 0.4;
const MAX_FOCAL = 1.6;

const dist = ([ax, ay]: XY, [bx, by]: XY) => Math.hypot(bx - ax, by - ay);

/** Mean of the top/bottom side lengths over the mean of the left/right ones. */
export function sideAspect([tl, tr, br, bl]: Quad): number {
  return (dist(tl, tr) + dist(bl, br)) / Math.max(1e-9, dist(tl, bl) + dist(tr, br));
}

/**
 * Width / height of the flat rectangle the quad is a photo of (Zhang & He, "Whiteboard scanning
 * and image enhancement"): the camera's focal length is estimated from the quad itself, with the
 * principal point at the image centre. With one vanishing point (a tilt about one axis only) the
 * focal length cannot be seen, so a typical phone lens is assumed instead.
 */
export function rectifiedAspect(quad: Quad, imageWidth: number, imageHeight: number): number {
  const [tl, tr, br, bl] = quad;
  const u0 = imageWidth / 2;
  const v0 = imageHeight / 2;
  type V = readonly [number, number, number];
  // Zhang & He number the corners m1 = TL, m2 = TR, m3 = BL, m4 = BR.
  const m1: V = [tl[0], tl[1], 1];
  const m2: V = [tr[0], tr[1], 1];
  const m3: V = [bl[0], bl[1], 1];
  const m4: V = [br[0], br[1], 1];
  const cross = (a: V, b: V): V => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const k2 = dot(cross(m1, m4), m3) / dot(cross(m2, m4), m3);
  const k3 = dot(cross(m1, m4), m2) / dot(cross(m3, m4), m2);
  const n2: V = [k2 * m2[0] - m1[0], k2 * m2[1] - m1[1], k2 * m2[2] - m1[2]];
  const n3: V = [k3 * m3[0] - m1[0], k3 * m3[1] - m1[1], k3 * m3[2] - m1[2]];
  const fallback = sideAspect(quad);
  const long = Math.max(imageWidth, imageHeight);
  const f2 =
    -(
      n2[0] * n3[0] -
      (n2[0] * n3[2] + n2[2] * n3[0]) * u0 +
      n2[2] * n3[2] * u0 * u0 +
      (n2[1] * n3[1] - (n2[1] * n3[2] + n2[2] * n3[1]) * v0 + n2[2] * n3[2] * v0 * v0)
    ) /
    (n2[2] * n3[2]);
  const measured = Math.sqrt(f2);
  const f =
    Number.isFinite(measured) && measured > MIN_FOCAL * long && measured < MAX_FOCAL * long
      ? measured
      : TYPICAL_FOCAL * long;
  // |A⁻¹ n|² with A = [[f, 0, u0], [0, f, v0], [0, 0, 1]].
  const len2 = (n: V) => ((n[0] - u0 * n[2]) / f) ** 2 + ((n[1] - v0 * n[2]) / f) ** 2 + n[2] ** 2;
  const aspect = Math.sqrt(len2(n2) / len2(n3));
  return Number.isFinite(aspect) && aspect > 0 ? aspect : fallback;
}

/**
 * DOCSCAN output in pixels: the card at 600 dpi when the photo holds that much detail, else at
 * 300 dpi, turned the way the photographed card lies. `shrink` = photo pixels per output pixel.
 */
export function docWarpSize(
  quad: Quad,
  imageWidth: number,
  imageHeight: number,
  card: { readonly longMM: number; readonly shortMM: number },
): { width: number; height: number; shrink: number } {
  const [tl, tr, br, bl] = quad;
  const across = (dist(tl, tr) + dist(bl, br)) / 2;
  const down = (dist(tl, bl) + dist(tr, br)) / 2;
  const photoLong = Math.max(across, down);
  const dpi = photoLong >= (card.longMM / 25.4) * 600 ? 600 : 300;
  const long = Math.round((card.longMM / 25.4) * dpi);
  const short = Math.round((card.shortMM / 25.4) * dpi);
  const landscape = rectifiedAspect(quad, imageWidth, imageHeight) >= 1;
  return {
    width: landscape ? long : short,
    height: landscape ? short : long,
    shrink: photoLong / long,
  };
}

/** Long-side cap of a free-aspect warp, in output pixels. */
export const FREE_WARP_MAX_LONG = 4_000;

/**
 * DOCS-2 free-aspect crop: the outlined rectangle at its own true aspect and at the photo's own
 * detail. ponytail: capped at FREE_WARP_MAX_LONG px in one pass; tile the warp if a page needs more.
 */
export function freeWarpSize(
  quad: Quad,
  imageWidth: number,
  imageHeight: number,
): { width: number; height: number; shrink: number } {
  const [tl, tr, br, bl] = quad;
  const photoLong = Math.max(
    (dist(tl, tr) + dist(bl, br)) / 2,
    (dist(tl, bl) + dist(tr, br)) / 2,
    1,
  );
  const long = Math.max(1, Math.round(Math.min(photoLong, FREE_WARP_MAX_LONG)));
  const aspect = rectifiedAspect(quad, imageWidth, imageHeight);
  return {
    width: aspect >= 1 ? long : Math.max(1, Math.round(long * aspect)),
    height: aspect >= 1 ? Math.max(1, Math.round(long / aspect)) : long,
    shrink: photoLong / long,
  };
}

// ---- Lanczos-3 perspective warp ----

const A = 3;

function lanczos(x: number): number {
  const ax = Math.abs(x);
  if (ax < 1e-9) return 1;
  if (ax >= A) return 0;
  const px = Math.PI * ax;
  return (A * Math.sin(px) * Math.sin(px / A)) / (px * px);
}

/**
 * The flat `width` × `height` card from `src` through `h` (output → source, pixel-edge
 * coordinates). `shrink` = source pixels per output pixel: above 1 the kernel is widened by it so
 * a photo bigger than the card does not alias. Outside the source is white.
 */
export function lanczosWarp(
  src: RgbaImage,
  width: number,
  height: number,
  h: Homography,
  shrink: number,
): RgbaImage {
  const out = new Uint8ClampedArray(width * height * 4);
  const { data, width: sw, height: sh } = src;
  const s = Math.max(1, shrink);
  const reach = A * s;
  const taps = Math.ceil(2 * reach) + 1;
  const wx = new Float32Array(taps);
  const wy = new Float32Array(taps);
  for (let j = 0; j < height; j += 1)
    for (let i = 0; i < width; i += 1) {
      const [ex, ey] = applyHomography(h, i + 0.5, j + 0.5);
      const x = ex - 0.5;
      const y = ey - 0.5;
      const o = (j * width + i) * 4;
      out[o + 3] = 255;
      if (!(x >= -1 && y >= -1 && x <= sw && y <= sh)) {
        out[o] = 255;
        out[o + 1] = 255;
        out[o + 2] = 255;
        continue;
      }
      const x0 = Math.floor(x - reach) + 1;
      const y0 = Math.floor(y - reach) + 1;
      let sx = 0;
      let sy = 0;
      for (let k = 0; k < taps; k += 1) {
        const a = lanczos((x - (x0 + k)) / s);
        const b = lanczos((y - (y0 + k)) / s);
        wx[k] = a;
        wy[k] = b;
        sx += a;
        sy += b;
      }
      let r = 0;
      let g = 0;
      let bl = 0;
      for (let ky = 0; ky < taps; ky += 1) {
        const fy = wy[ky] ?? 0;
        if (fy === 0) continue;
        const row = Math.min(sh - 1, Math.max(0, y0 + ky)) * sw;
        for (let kx = 0; kx < taps; kx += 1) {
          const f = fy * (wx[kx] ?? 0);
          if (f === 0) continue;
          const p = (row + Math.min(sw - 1, Math.max(0, x0 + kx))) * 4;
          r += f * (data[p] ?? 0);
          g += f * (data[p + 1] ?? 0);
          bl += f * (data[p + 2] ?? 0);
        }
      }
      const norm = 1 / (sx * sy);
      out[o] = r * norm;
      out[o + 1] = g * norm;
      out[o + 2] = bl * norm;
    }
  return { data: out, width, height };
}
