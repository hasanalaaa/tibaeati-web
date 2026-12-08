import { applyTone, isNeutralTone, type ToneAdjustment } from './tone';

/**
 * A measured printer colour profile: an RGB -> RGB table on a `size`^3 grid over 0..255.
 * Entry (r, g, b) is the RGB to send so the printer reproduces sRGB colour (r, g, b) as closely
 * as it can (relative colorimetric, black point compensated, out-of-gamut colours pulled in at
 * their own hue and lightness). Red is the slowest index: offset = ((r * size + g) * size + b) * 3.
 */
export interface ColorLut {
  readonly size: number;
  readonly data: Uint8Array;
}

/** What a print does to raster colour: the user's tone pick, then the printer's profile. */
export interface PrintColor {
  readonly tone?: ToneAdjustment;
  readonly lut?: ColorLut;
}

export const hasColorWork = (color: PrintColor | undefined): color is PrintColor =>
  !!color && (!!color.lut || (!!color.tone && !isNeutralTone(color.tone)));

export function decodeColorLut(size: number, base64: string): ColorLut {
  const binary = atob(base64);
  const data = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) data[i] = binary.charCodeAt(i);
  if (size < 2 || data.length !== size ** 3 * 3) {
    throw new Error(
      `colour table holds ${String(data.length)} bytes, expected ${String(size ** 3 * 3)}`,
    );
  }
  return { size, data };
}

/** Applies `lut` to RGBA pixels in place (alpha untouched), tetrahedral interpolation. */
export function applyColorLut(pixels: Uint8ClampedArray, lut: ColorLut): void {
  const n = lut.size;
  const t = lut.data;
  // Per channel value: the lower grid index and the fraction above it.
  const base = new Int32Array(256);
  const frac = new Float32Array(256);
  for (let v = 0; v < 256; v += 1) {
    const p = (v * (n - 1)) / 255;
    const i = Math.min(Math.floor(p), n - 2);
    base[v] = i;
    frac[v] = p - i;
  }
  const sr = n * n * 3;
  const sg = n * 3;
  const sb = 3;
  const s3 = sr + sg + sb;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i] ?? 0;
    const g = pixels[i + 1] ?? 0;
    const b = pixels[i + 2] ?? 0;
    const fr = frac[r] ?? 0;
    const fg = frac[g] ?? 0;
    const fb = frac[b] ?? 0;
    const o = (base[r] ?? 0) * sr + (base[g] ?? 0) * sg + (base[b] ?? 0) * sb;
    // The tetrahedron is the corner path 000 -> s1 -> s2 -> 111 the fractions' order picks.
    // Plain assignments, no destructuring: this loop runs once per pixel.
    let s1: number, s2: number, w0: number, w1: number, w2: number, w3: number;
    if (fr >= fg && fg >= fb) {
      s1 = sr;
      s2 = sr + sg;
      w0 = 1 - fr;
      w1 = fr - fg;
      w2 = fg - fb;
      w3 = fb;
    } else if (fr >= fb && fb >= fg) {
      s1 = sr;
      s2 = sr + sb;
      w0 = 1 - fr;
      w1 = fr - fb;
      w2 = fb - fg;
      w3 = fg;
    } else if (fb >= fr && fr >= fg) {
      s1 = sb;
      s2 = sr + sb;
      w0 = 1 - fb;
      w1 = fb - fr;
      w2 = fr - fg;
      w3 = fg;
    } else if (fb >= fg && fg >= fr) {
      s1 = sb;
      s2 = sg + sb;
      w0 = 1 - fb;
      w1 = fb - fg;
      w2 = fg - fr;
      w3 = fr;
    } else if (fg >= fb && fb >= fr) {
      s1 = sg;
      s2 = sg + sb;
      w0 = 1 - fg;
      w1 = fg - fb;
      w2 = fb - fr;
      w3 = fr;
    } else {
      s1 = sg;
      s2 = sr + sg;
      w0 = 1 - fg;
      w1 = fg - fr;
      w2 = fr - fb;
      w3 = fb;
    }
    // Uint8ClampedArray rounds to nearest on store.
    for (let c = 0; c < 3; c += 1) {
      pixels[i + c] =
        w0 * (t[o + c] ?? 0) +
        w1 * (t[o + s1 + c] ?? 0) +
        w2 * (t[o + s2 + c] ?? 0) +
        w3 * (t[o + s3 + c] ?? 0);
    }
  }
}

/** The user's tone first (a taste choice on the image), then the printer's measured profile. */
export function applyPrintColor(pixels: Uint8ClampedArray, color: PrintColor): void {
  if (color.tone && !isNeutralTone(color.tone)) applyTone(pixels, color.tone);
  if (color.lut) applyColorLut(pixels, color.lut);
}
