import { isPhotographic } from './photographic';

function pixels(n: number, at: (i: number) => readonly [number, number, number]) {
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i += 1) out.set([...at(i), 255], i * 4);
  return out;
}

describe('isPhotographic', () => {
  it('keeps flat art (fills, text and its grey anti-aliasing) as PNG', () => {
    const flat = pixels(65_536, (i) => {
      if (i % 7 === 0) return [28, 79, 143];
      const grey = i % 13 === 0 ? (i * 31) % 256 : 255;
      return [grey, grey, grey];
    });
    expect(isPhotographic(flat)).toBe(false);
  });

  it('sends a noisy scan or photo to JPEG', () => {
    let seed = 7;
    const noise = () => (seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) % 9;
    const scan = pixels(65_536, (i) => [200 + noise(), 180 + noise(), (i % 256) / 4 + noise()]);
    expect(isPhotographic(scan)).toBe(true);
  });

  it('treats a tiny sample as flat', () => {
    expect(isPhotographic(pixels(100, (i) => [i, i, i]))).toBe(false);
  });
});
