import { defaultEnhanceOptions, enhanceRgba, type EnhanceOptions } from './enhance';
import type { QualityMetrics } from './metrics';

const W = 200;
const H = 120;
const OFF: EnhanceOptions = {
  levels: false,
  sharpen: 0,
  denoise: false,
  noiseSigma: 0,
  preset: 'none',
};

/** Greyish paper (level `paper`) with a dark blue panel and a red stripe. */
function card(paper = 200): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1)
    for (let x = 0; x < W; x += 1) {
      const px: readonly [number, number, number] =
        x > 20 && x < 90 && y > 20 && y < 100
          ? [40, 50, 110]
          : y > 105
            ? [180, 40, 40]
            : [paper, paper, paper - 4];
      rgba.set([...px, 255], (y * W + x) * 4);
    }
  return rgba;
}

const metrics = (over: Partial<QualityMetrics>): QualityMetrics => ({
  sharpnessMm: 0.1,
  noiseSigma: 1,
  glareRatio: 0,
  exposureBias: 0,
  illuminationVariance: 0,
  blockiness: 1,
  ...over,
});

describe('enhance@2', () => {
  it('picks steps from the metrics: no sharpening when sharp, denoise only when noisy', () => {
    expect(defaultEnhanceOptions(metrics({})).sharpen).toBe(0);
    expect(defaultEnhanceOptions(metrics({ sharpnessMm: 0.4 })).sharpen).toBe(1);
    expect(defaultEnhanceOptions(metrics({ sharpnessMm: undefined })).sharpen).toBe(0);
    expect(defaultEnhanceOptions(metrics({})).denoise).toBe(false);
    expect(defaultEnhanceOptions(metrics({ noiseSigma: 7 })).denoise).toBe(true);
  });

  it('levels stretch a flat picture and clip at most 0.5 % at each end', () => {
    const img = card(200);
    // A dull copy: everything between 60 and 200.
    for (let i = 0; i < img.length; i += 4)
      for (let c = 0; c < 3; c += 1) img[i + c] = 60 + ((img[i + c] ?? 0) * 140) / 255;
    const input = Uint8ClampedArray.from({ length: img.length / 4 }, (_, p) => img[p * 4 + 1] ?? 0);
    enhanceRgba(img, W, H, { ...OFF, levels: true });
    // Clipped = merged: input levels strictly beyond the lowest level that became white (or above
    // the highest that became black) lost their difference.
    let whiteFrom = 256;
    let blackTo = -1;
    input.forEach((v, p) => {
      if ((img[p * 4 + 1] ?? 0) >= 255) whiteFrom = Math.min(whiteFrom, v);
      if ((img[p * 4 + 1] ?? 0) <= 0) blackTo = Math.max(blackTo, v);
    });
    const merged = (test: (v: number) => boolean) => input.filter(test).length / input.length;
    expect(merged((v) => v > whiteFrom)).toBeLessThanOrEqual(0.005);
    expect(merged((v) => v < blackTo)).toBeLessThanOrEqual(0.005);
    // The stretch did happen (gain capped at 2.5): the paper was 200·140/255 + 60 ≈ 170.
    expect(img[(5 * W + 150) * 4 + 1]).toBeGreaterThan(210);
  });

  it('"whiten background" puts the paper at white and keeps the colours', () => {
    const img = card(200);
    enhanceRgba(img, W, H, { ...OFF, preset: 'whiten' });
    expect(img[(5 * W + 150) * 4]).toBe(255);
    const red = (110 * W + 100) * 4;
    expect(img[red]).toBeGreaterThan((img[red + 1] ?? 0) + 100);
  });

  it('"black-and-white copy" is grey with white paper', () => {
    const img = card(200);
    enhanceRgba(img, W, H, { ...OFF, preset: 'blackWhite' });
    for (const p of [5 * W + 150, 50 * W + 50, 110 * W + 100]) {
      expect(img[p * 4]).toBe(img[p * 4 + 1]);
      expect(img[p * 4 + 1]).toBe(img[p * 4 + 2]);
    }
    expect(img[(5 * W + 150) * 4]).toBe(255);
  });

  it('sharpening steepens an edge; denoise smooths flat noise but keeps the edge', () => {
    // Unsharp masking leaves a linear ramp's middle alone and steepens its ends.
    const edge = (rgba: Uint8ClampedArray) =>
      (rgba[(60 * W + 97) * 4] ?? 0) - (rgba[(60 * W + 83) * 4] ?? 0);
    const soft = card();
    for (let x = 85; x < 96; x += 1)
      for (let y = 0; y < H; y += 1) {
        const v = 40 + ((x - 85) * 160) / 11;
        soft.set([v, v, v], (y * W + x) * 4);
      }
    const before = edge(soft);
    enhanceRgba(soft, W, H, { ...OFF, sharpen: 1 });
    expect(edge(soft)).toBeGreaterThan(before);

    const noisy = card();
    let seed = 5;
    for (let i = 0; i < noisy.length; i += 4) {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      const n = (seed % 17) - 8;
      for (let c = 0; c < 3; c += 1) noisy[i + c] = (noisy[i + c] ?? 0) + n;
    }
    const sd = (rgba: Uint8ClampedArray) => {
      const vals: number[] = [];
      for (let y = 2; y < 18; y += 1)
        for (let x = 120; x < 190; x += 1) vals.push(rgba[(y * W + x) * 4 + 1] ?? 0);
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      return Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
    };
    const noiseBefore = sd(noisy);
    enhanceRgba(noisy, W, H, { ...OFF, denoise: true, noiseSigma: 5 });
    expect(sd(noisy)).toBeLessThan(noiseBefore * 0.7);
    // The panel edge (40 → 200) survives.
    expect(
      (noisy[(60 * W + 95) * 4 + 1] ?? 0) - (noisy[(60 * W + 85) * 4 + 1] ?? 0),
    ).toBeGreaterThan(120);
  });
});
