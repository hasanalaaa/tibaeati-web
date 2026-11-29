import { lanczosRotate, type RgbaImage } from './resample';

function image(width: number, height: number, at: (x: number, y: number) => number): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const v = at(x, y);
      data.set([v, v, v, 255], (y * width + x) * 4);
    }
  return { data, width, height };
}

const red = (img: RgbaImage, x: number, y: number) => img.data[(y * img.width + x) * 4] ?? -1;

describe('lanczosRotate', () => {
  const noise = image(40, 30, (x, y) => (x * 37 + y * 91 + x * y * 13) % 256);

  it('copies pixels exactly when the cut is straight and pixel-aligned', () => {
    const out = lanczosRotate(noise, 20, 10, 20, 15, 0);
    for (let y = 0; y < 10; y += 1)
      for (let x = 0; x < 20; x += 1) expect(red(out, x, y)).toBe(red(noise, x + 10, y + 10));
  });

  it('turns a quarter exactly', () => {
    // Output (i, j) samples source (cx - (j + 0.5 - h/2), cy + (i + 0.5 - w/2)) at pixel centres.
    const out = lanczosRotate(noise, 10, 20, 20, 15, Math.PI / 2);
    for (let j = 0; j < 20; j += 1)
      for (let i = 0; i < 10; i += 1) expect(red(out, i, j)).toBe(red(noise, 29 - j, 10 + i));
  });

  it('keeps a smooth ramp within one level at any angle, and paints outside white', () => {
    const ramp = image(200, 200, (x, y) => x + y / 2);
    const out = lanczosRotate(ramp, 60, 40, 100, 100, 0.3);
    const c = Math.cos(0.3);
    const s = Math.sin(0.3);
    for (const [i, j] of [
      [5, 5],
      [30, 20],
      [55, 35],
    ] as const) {
      const u = i + 0.5 - 30;
      const v = j + 0.5 - 20;
      const x = 100 + u * c - v * s - 0.5;
      const y = 100 + u * s + v * c - 0.5;
      expect(Math.abs(red(out, i, j) - (x + y / 2))).toBeLessThanOrEqual(1);
    }
    const outside = lanczosRotate(ramp, 4, 4, -50, -50, 0);
    expect(red(outside, 1, 1)).toBe(255);
  });
});
