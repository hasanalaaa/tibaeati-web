import { describe, expect, it } from 'vitest';
import {
  applyColorLut,
  applyPrintColor,
  decodeColorLut,
  hasColorWork,
  type ColorLut,
} from './printColor';
import { toneFor } from './tone';

function lutOf(
  size: number,
  f: (r: number, g: number, b: number) => [number, number, number],
): ColorLut {
  const data = new Uint8Array(size ** 3 * 3);
  const v = (k: number) => (k * 255) / (size - 1);
  for (let r = 0; r < size; r += 1)
    for (let g = 0; g < size; g += 1)
      for (let b = 0; b < size; b += 1) {
        data.set(f(v(r), v(g), v(b)).map(Math.round), ((r * size + g) * size + b) * 3);
      }
  return { size, data };
}

const pixelsOf = (colors: readonly (readonly [number, number, number])[]) =>
  new Uint8ClampedArray(colors.flatMap(([r, g, b]) => [r, g, b, 200]));

const SAMPLES: [number, number, number][] = [];
for (let r = 0; r < 256; r += 17)
  for (let g = 3; g < 256; g += 23) for (let b = 7; b < 256; b += 31) SAMPLES.push([r, g, b]);

describe('applyColorLut', () => {
  it('leaves every colour unchanged through an identity table', () => {
    const px = pixelsOf(SAMPLES);
    applyColorLut(
      px,
      lutOf(17, (r, g, b) => [r, g, b]),
    );
    expect(Array.from(px)).toEqual(Array.from(pixelsOf(SAMPLES)));
  });

  it('reproduces a mixing linear map between grid points (tetrahedral interpolation)', () => {
    // Linear in r, g, b, so every tetrahedron interpolates it exactly; only node rounding remains.
    const f = (r: number, g: number, b: number): [number, number, number] => [
      0.5 * r + 0.25 * g + 0.25 * b,
      255 - g,
      0.2 * r + 0.8 * b,
    ];
    const px = pixelsOf(SAMPLES);
    applyColorLut(px, lutOf(17, f));
    SAMPLES.forEach(([r, g, b], i) => {
      const want = f(r, g, b);
      for (let c = 0; c < 3; c += 1) {
        expect(Math.abs((px[i * 4 + c] ?? 0) - (want[c] ?? 0))).toBeLessThanOrEqual(1);
      }
      expect(px[i * 4 + 3]).toBe(200);
    });
  });

  it('hits the table exactly on grid nodes, including 0 and 255', () => {
    const lut = lutOf(5, (r, g, b) => [255 - r, b, g]);
    const px = pixelsOf([
      [0, 0, 0],
      [255, 255, 255],
    ]);
    applyColorLut(px, lut);
    expect(Array.from(px)).toEqual([255, 0, 0, 200, 0, 255, 255, 200]);
  });
});

describe('decodeColorLut', () => {
  it('decodes base64 and rejects a table of the wrong length', () => {
    const lut = lutOf(2, (r, g, b) => [r, g, b]);
    const b64 = btoa(String.fromCharCode(...lut.data));
    expect(Array.from(decodeColorLut(2, b64).data)).toEqual(Array.from(lut.data));
    expect(() => decodeColorLut(3, b64)).toThrow(/expected 81/);
  });
});

describe('applyPrintColor', () => {
  it('applies the tone before the table', () => {
    const invert = lutOf(3, (r, g, b) => [255 - r, 255 - g, 255 - b]);
    const tone = toneFor(1, 'neutral');
    const viaTone = pixelsOf([[128, 128, 128]]);
    applyPrintColor(viaTone, { tone });
    const both = pixelsOf([[128, 128, 128]]);
    applyPrintColor(both, { tone, lut: invert });
    expect(both[0]).toBe(255 - (viaTone[0] ?? 0));
  });

  it('reports whether a colour step does any work', () => {
    expect(hasColorWork(undefined)).toBe(false);
    expect(hasColorWork({ tone: toneFor(3, 'neutral') })).toBe(false);
    expect(hasColorWork({ tone: toneFor(4, 'neutral') })).toBe(true);
    expect(hasColorWork({ lut: lutOf(2, (r, g, b) => [r, g, b]) })).toBe(true);
  });
});
