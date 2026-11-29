/**
 * SCAN-2 (plan §5.1-6): the one resampling a scanned card goes through, a Lanczos-3 rotation.
 * Canvas rotation is bilinear in most browsers and softens fine print; Lanczos-3 keeps it sharp
 * and gives the same pixels in every browser. Pure maths: runs in the render worker and in Vitest.
 */

const A = 3;
const LUT_STEPS = 1024;
/** Kernel L(x) = sinc(x)·sinc(x/3) for 0 ≤ x < 3, sampled every 1/1024 px. */
const KERNEL = (() => {
  const table = new Float32Array(A * LUT_STEPS + 1);
  for (let i = 0; i < table.length; i += 1) {
    const x = i / LUT_STEPS;
    if (x === 0) table[i] = 1;
    else if (x < A) {
      const px = Math.PI * x;
      table[i] = (A * Math.sin(px) * Math.sin(px / A)) / (px * px);
    }
  }
  return table;
})();

const kernel = (x: number) => KERNEL[Math.round(Math.abs(x) * LUT_STEPS)] ?? 0;

export interface RgbaImage {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

/**
 * An opaque `width` × `height` image whose centre is the source point (cx, cy) and whose x axis
 * runs at `angle` radians in the source: the card cut out upright. Source coordinates are pixel
 * edges (pixel i covers [i, i + 1)). Outside the source is white.
 */
export function lanczosRotate(
  src: RgbaImage,
  width: number,
  height: number,
  cx: number,
  cy: number,
  angle: number,
): RgbaImage {
  const out = new Uint8ClampedArray(width * height * 4);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const wx = new Float32Array(2 * A);
  const wy = new Float32Array(2 * A);
  const { data, width: sw, height: sh } = src;
  for (let j = 0; j < height; j += 1) {
    const v = j + 0.5 - height / 2;
    for (let i = 0; i < width; i += 1) {
      const u = i + 0.5 - width / 2;
      // Source position in pixel-centre coordinates.
      const x = cx + u * c - v * s - 0.5;
      const y = cy + u * s + v * c - 0.5;
      const o = (j * width + i) * 4;
      out[o + 3] = 255;
      if (x < -1 || y < -1 || x > sw || y > sh) {
        out[o] = 255;
        out[o + 1] = 255;
        out[o + 2] = 255;
        continue;
      }
      const x0 = Math.floor(x) - A + 1;
      const y0 = Math.floor(y) - A + 1;
      let sx = 0;
      let sy = 0;
      for (let k = 0; k < 2 * A; k += 1) {
        const a = kernel(x - (x0 + k));
        const b = kernel(y - (y0 + k));
        wx[k] = a;
        wy[k] = b;
        sx += a;
        sy += b;
      }
      let r = 0;
      let g = 0;
      let bl = 0;
      for (let ky = 0; ky < 2 * A; ky += 1) {
        const fy = wy[ky] ?? 0;
        if (fy === 0) continue;
        const row = Math.min(sh - 1, Math.max(0, y0 + ky)) * sw;
        for (let kx = 0; kx < 2 * A; kx += 1) {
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
  }
  return { data: out, width, height };
}
