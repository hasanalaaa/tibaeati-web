/* eslint-disable @typescript-eslint/no-non-null-assertion -- fixtures index buffers of known length */
import type { Rect } from '../geometry';
import { enhanceRgba, type EnhanceOptions } from './enhance';
import { lumaGrid } from './luma';
import { QUALITY_MAX_SIDE, analyzeQuality, warrantsPreflightWarning } from './quality';
import type { ScanQualityGrade } from './quality';

const ENHANCE: EnhanceOptions = {
  levels: true,
  sharpen: 0.5,
  denoise: false,
  noiseSigma: 0,
  preset: 'none',
};

// ---- synthetic fixtures (SyntheticSheet / DriftedSheet / ScanFixtures) ----

interface Img {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

function blank(width: number, height: number, value = 255): Img {
  const data = new Uint8ClampedArray(width * height * 4).fill(value);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { width, height, data };
}

/** Anti-aliased axis-aligned fill (coverage per pixel), like CoreGraphics. */
function fill(img: Img, r: Rect): void {
  const x0 = Math.max(0, Math.floor(r.x));
  const x1 = Math.min(img.width, Math.ceil(r.x + r.width));
  const y0 = Math.max(0, Math.floor(r.y));
  const y1 = Math.min(img.height, Math.ceil(r.y + r.height));
  for (let y = y0; y < y1; y += 1) {
    const cy = Math.min(y + 1, r.y + r.height) - Math.max(y, r.y);
    for (let x = x0; x < x1; x += 1) {
      const cov = cy * (Math.min(x + 1, r.x + r.width) - Math.max(x, r.x));
      if (cov <= 0) continue;
      const i = (y * img.width + x) * 4;
      for (let c = 0; c < 3; c += 1) img.data[i + c] = img.data[i + c]! * (1 - cov);
    }
  }
}

function sharpSyntheticImage(width = 900, height = 560): Img {
  const img = blank(width, height);
  for (let x = 0; x < width; x += 6) fill(img, { x, y: 40, width: 2.5, height: height - 80 });
  for (let y = 0; y < height; y += 9) fill(img, { x: 30, y, width: width - 60, height: 3 });
  for (let x = 0; x + 20 <= width; x += 48) {
    fill(img, { x, y: height / 2 - 30, width: 20, height: 60 });
  }
  return img;
}

const lin = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const srgb = (c: number) =>
  255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.max(0, c) ** (1 / 2.4) - 0.055);

/** Gaussian blur σ = radius in linear light (CIGaussianBlur semantics), edge-clamped, same extent. */
function gaussianBlurred(img: Img, sigma: number): Img {
  const r = Math.ceil(sigma * 3);
  const k = Array.from({ length: 2 * r + 1 }, (_, i) =>
    Math.exp(-((i - r) ** 2) / (2 * sigma ** 2)),
  );
  const sum = k.reduce((a, b) => a + b, 0);
  const pass = (src: Float32Array, horizontal: boolean): Float32Array => {
    const out = new Float32Array(src.length);
    for (let y = 0; y < img.height; y += 1) {
      for (let x = 0; x < img.width; x += 1) {
        for (let c = 0; c < 4; c += 1) {
          let acc = 0;
          for (let j = -r; j <= r; j += 1) {
            const sx = horizontal ? Math.min(img.width - 1, Math.max(0, x + j)) : x;
            const sy = horizontal ? y : Math.min(img.height - 1, Math.max(0, y + j));
            acc += src[(sy * img.width + sx) * 4 + c]! * k[j + r]!;
          }
          out[(y * img.width + x) * 4 + c] = acc / sum;
        }
      }
    }
    return out;
  };
  const linear = Float32Array.from(img.data, (v, i) => (i % 4 === 3 ? v : lin(v)));
  const blurred = pass(pass(linear, true), false);
  return { ...img, data: Uint8ClampedArray.from(blurred, (v, i) => (i % 4 === 3 ? v : srgb(v))) };
}

const quality = (img: Img) =>
  analyzeQuality(lumaGrid(img.data, img.width, img.height, QUALITY_MAX_SIDE));
const order: Record<ScanQualityGrade, number> = { a: 0, b: 1, c: 2, d: 3 };

describe('ScanAnalysisServiceTests (ported)', () => {
  const sharp = sharpSyntheticImage();

  it('testSharpImageScoresMeaningfullyHigherThanBlurredOne', () => {
    const a = quality(sharp);
    const b = quality(gaussianBlurred(sharp, 5));
    expect(a.sharpnessScore).toBeGreaterThan(b.sharpnessScore);
    expect(a.sharpnessScore - b.sharpnessScore).toBeGreaterThan(0.05);
    if (order[a.overallGrade] >= order.b) expect(b.overallGrade).not.toBe('a');
  });

  it('testGradesSpanProtectedScaleAndWarningThreshold', () => {
    const a = quality(sharp);
    const poor = quality(gaussianBlurred(sharp, 12));
    expect(order[a.overallGrade]).toBeLessThanOrEqual(order[poor.overallGrade]);
    expect(order.b).toBeLessThan(order.c);
    expect(warrantsPreflightWarning(poor)).toBe(order[poor.overallGrade] >= order.c);
  });

  it('testExposureFallsForOverexposedWhiteSheet', () => {
    const report = quality(blank(400, 300));
    expect(report.exposureScore).toBeLessThan(0.9);
  });

  it('testEnhancementPreservesContrastAndCardColor', () => {
    const copy = { ...sharp, data: new Uint8ClampedArray(sharp.data) };
    enhanceRgba(copy.data, copy.width, copy.height, ENHANCE);
    expect(quality(copy).sharpnessScore).toBeGreaterThanOrEqual(
      0.8 * quality(sharp).sharpnessScore,
    );

    const red = blank(64, 40);
    for (let i = 0; i < red.data.length; i += 4) {
      red.data[i + 1] = 0;
      red.data[i + 2] = 0;
    }
    enhanceRgba(red.data, red.width, red.height, ENHANCE);
    const avg = [0, 0, 0];
    for (let i = 0; i < red.data.length; i += 4) {
      for (let c = 0; c < 3; c += 1) avg[c]! += red.data[i + c]! / (red.data.length / 4);
    }
    expect(avg[0]).toBeGreaterThan(200);
    expect(avg[1]).toBeLessThan(60);
    expect(avg[2]).toBeLessThan(60);
  });

  it('testTwelveMegapixelAnalysisCompletesUnder700Milliseconds', () => {
    const big = blank(4000, 3000);
    for (let x = 0; x < big.width; x += 40) fill(big, { x, y: 0, width: 12, height: big.height });
    const start = performance.now();
    const report = quality(big);
    expect(performance.now() - start).toBeLessThan(700);
    expect(report.sharpnessScore).toBeGreaterThanOrEqual(0);
  });
});
