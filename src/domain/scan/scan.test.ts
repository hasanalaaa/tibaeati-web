/* eslint-disable @typescript-eslint/no-non-null-assertion -- fixtures index buffers of known length */
import { SolveError } from '../calibration/solver';
import { midX, midY } from '../geometry';
import type { Rect } from '../geometry';
import { IDENTITY_CALIBRATION } from '../models/projectSettings';
import type { DuplexBindingEdge, DuplexCalibrationTransform } from '../models/projectSettings';
import { VerificationMathError } from '../verification/verificationMath';
import { enhanceRgba } from './enhance';
import { VERIFICATION_MAX_SIDE, WIZARD_MAX_SIDE, detectFrame } from './frame';
import { lumaGrid } from './luma';
import { PAPER_SIZES } from '../models/projectSettings';
import type { Size } from '../geometry';
import { solveSheet as solveSheetOn, verifySheets as verifySheetsOn } from './pipeline';
import type { ScannedSheet } from './pipeline';
import {
  QUALITY_MAX_SIDE,
  analyzeQuality,
  suggestionIDs,
  warrantsPreflightWarning,
} from './quality';
import type { ScanQualityGrade } from './quality';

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

function hollow(img: Img, r: Rect, t: number): void {
  fill(img, { x: r.x, y: r.y, width: r.width, height: t });
  fill(img, { x: r.x, y: r.y + r.height - t, width: r.width, height: t });
  fill(img, { x: r.x, y: r.y, width: t, height: r.height });
  fill(img, { x: r.x + r.width - t, y: r.y, width: t, height: r.height });
}

const A4 = PAPER_SIZES.a4.sizeMM;
const page = (p: number, paper: Size = A4): Img =>
  blank(Math.round(paper.width * p), Math.round(paper.height * p));
// The ported Swift tests all print on A4.
const solveSheet = (sheet: ScannedSheet) => solveSheetOn(sheet, A4);
const verifySheets = (
  front: ScannedSheet,
  back: ScannedSheet,
  edge: DuplexBindingEdge,
  active: DuplexCalibrationTransform,
) => verifySheetsOn(front, back, edge, active, A4);

function syntheticSheet(p: number, driftX = 1, driftY = 1, withFrame = true, paper: Size = A4) {
  const img = page(p, paper);
  const w = 100 * driftX * p;
  const h = 150 * driftY * p;
  const frameRect = { x: (img.width - w) / 2, y: (img.height - h) / 2, width: w, height: h };
  if (withFrame) hollow(img, frameRect, 3);
  return { img, frameRect };
}

function driftedSheet(
  p: number,
  scaleX: number,
  scaleY: number,
  offsetXMM: number,
  offsetYMM: number,
  withFrame = true,
): Img {
  const img = page(p);
  const w = 100 * scaleX * p;
  const h = 150 * scaleY * p;
  const cx = img.width / 2 + offsetXMM * p;
  const cy = img.height / 2 + offsetYMM * p;
  if (withFrame) {
    hollow(img, { x: cx - w / 2, y: cy - h / 2, width: w, height: h }, Math.max(3, 0.5 * p));
  }
  return img;
}

function scanned(img: Img, maxSide: number): ScannedSheet {
  const grid = lumaGrid(img.data, img.width, img.height, maxSide);
  return { frame: detectFrame(grid, img.width, img.height), width: img.width, height: img.height };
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
    expect(suggestionIDs(report)).toContain('exposure');
  });

  it('does not nag about exposure on a well exposed image (D16)', () => {
    expect(suggestionIDs(quality(blank(400, 300, 128)))).not.toContain('exposure');
  });

  it('testEnhancementPreservesContrastAndCardColor', () => {
    const copy = { ...sharp, data: new Uint8ClampedArray(sharp.data) };
    enhanceRgba(copy.data, copy.width, copy.height);
    expect(quality(copy).sharpnessScore).toBeGreaterThanOrEqual(
      0.8 * quality(sharp).sharpnessScore,
    );

    const red = blank(64, 40);
    for (let i = 0; i < red.data.length; i += 4) {
      red.data[i + 1] = 0;
      red.data[i + 2] = 0;
    }
    enhanceRgba(red.data, red.width, red.height);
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

describe('CalibrationSolver frame detection + wizard gate (ported)', () => {
  it('testBlankPageThrowsFrameNotFound', () => {
    const { img } = syntheticSheet(4, 1, 1, false);
    expect(() => solveSheet(scanned(img, WIZARD_MAX_SIDE))).toThrow(SolveError);
  });

  it('testFullPipelineFindsFrameAndRecoversDriftDirection', () => {
    // 1.5 %: the largest drift a healthy printer shows; 3 % and up is refused as a scaled print.
    const { solution } = solveSheet(scanned(syntheticSheet(4, 1.015).img, WIZARD_MAX_SIDE));
    expect(solution.scaleX).toBeLessThan(1);
    expect(Math.abs(solution.scaleY - 1)).toBeLessThanOrEqual(0.02);
    expect(Math.abs(solution.measuredFrameWidthMM - 101.5)).toBeLessThanOrEqual(1.5);
  });

  it('testDetectedFrameMatchesDrawnGeometryWithinOnePercent', () => {
    const { img, frameRect } = syntheticSheet(4, 1.02);
    const found = scanned(img, WIZARD_MAX_SIDE).frame!;
    const near = (a: number, b: number) => {
      expect(Math.abs(a - b) / b).toBeLessThanOrEqual(0.01);
    };
    near(found.width, frameRect.width);
    near(found.height, frameRect.height);
    near(midX(found), midX(frameRect));
    near(midY(found), midY(frameRect));
  });

  it('testWizardAcceptsCleanSheet', () => {
    const { solution, accepted } = solveSheet(scanned(syntheticSheet(4).img, WIZARD_MAX_SIDE));
    expect(Math.abs(solution.scaleX - 1)).toBeLessThanOrEqual(0.02);
    expect(accepted.scaleX).toBeCloseTo(solution.scaleX, 4);
    expect(accepted.scaleY).toBeCloseTo(solution.scaleY, 4);
  });

  it('solves a sheet printed on Letter only when told the paper (CAL-PAPER)', () => {
    const letter = PAPER_SIZES.letter.sizeMM;
    const sheet = scanned(syntheticSheet(4, 1, 1, true, letter).img, WIZARD_MAX_SIDE);
    const { solution } = solveSheetOn(sheet, letter);
    expect(Math.abs(solution.scaleX - 1)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(solution.scaleY - 1)).toBeLessThanOrEqual(0.01);
    // Assuming A4 reads Letter's 279.4 mm height as 297 mm: a 6 % error, refused as scaled.
    expect(() => solveSheetOn(sheet, A4)).toThrow(SolveError);
  });

  it('refuses a scaled print (CAL-FIT) instead of saving it as a calibration', () => {
    for (const factor of [1.06, 0.96]) {
      const run = () => solveSheet(scanned(syntheticSheet(4, factor).img, WIZARD_MAX_SIDE));
      expect(run).toThrow(SolveError);
      try {
        run();
      } catch (e) {
        expect((e as SolveError).failure.kind).toBe('scaledPrint');
      }
    }
  });
});

describe('VerificationServiceTests (ported)', () => {
  it('testServiceRecoversKnownDriftFromSyntheticSheets', () => {
    const p = 12;
    const report = verifySheets(
      scanned(driftedSheet(p, 1, 1, 0, 0), 2400),
      scanned(driftedSheet(p, 1.005, 1814 / 1800, 4 / p, -5 / p), 2400),
      'longEdge',
      IDENTITY_CALIBRATION,
    );
    const m = report.measurement;
    expect(Math.abs(m.residualOffsetXMM - 4 / p)).toBeLessThanOrEqual(0.12);
    expect(Math.abs(m.residualOffsetYMM + 5 / p)).toBeLessThanOrEqual(0.12);
    expect(Math.abs(m.residualScaleX - 1.005)).toBeLessThanOrEqual(0.003);
    expect(Math.abs(m.residualScaleY - 1814 / 1800)).toBeLessThanOrEqual(0.003);
    expect(m.confidence).toBeGreaterThanOrEqual(0.55);
  });

  it('refuses sheets printed with Fit to page (CAL-FIT)', () => {
    const p = 12;
    const run = () =>
      verifySheets(
        scanned(driftedSheet(p, 0.96, 0.96, 0, 0), 2400),
        scanned(driftedSheet(p, 0.96, 0.96, 0, 0), 2400),
        'longEdge',
        IDENTITY_CALIBRATION,
      );
    expect(run).toThrow(VerificationMathError);
    try {
      run();
    } catch (e) {
      expect((e as VerificationMathError).failure.kind).toBe('scaledPrint');
    }
  });

  it('testServiceThrowsMissingFrameOnBlankPage', () => {
    const empty = scanned(driftedSheet(4, 1, 1, 0, 0, false), 1200);
    expect(() => verifySheets(empty, empty, 'longEdge', IDENTITY_CALIBRATION)).toThrow(
      VerificationMathError,
    );
  });

  it('testClosedLoopReducesKnownVerticalDriftByAtLeastEightyPercent', () => {
    const p = 16;
    const front = scanned(driftedSheet(p, 1, 1, 0, 0), 4800);
    const round1 = verifySheets(
      front,
      scanned(driftedSheet(p, 1, 1.005, 0, 0.4), 4800),
      'longEdge',
      IDENTITY_CALIBRATION,
    );
    const r1 = round1.measurement.residualOffsetYMM;
    expect(Math.abs(r1 - 0.4)).toBeLessThanOrEqual(0.09);
    expect(r1).toBeGreaterThan(0.2);
    expect(round1.safetyGate.kind).toBe('applyDirectly');
    expect(Math.abs(round1.mergedValues.y + 0.4)).toBeLessThanOrEqual(0.09);

    const corrected = {
      offsetXMM: round1.mergedValues.x,
      offsetYMM: round1.mergedValues.y,
      scaleX: round1.mergedValues.scaleX,
      scaleY: round1.mergedValues.scaleY,
    };
    const round2 = verifySheets(
      front,
      scanned(
        driftedSheet(p, 1, corrected.scaleY * 1.005, 0, corrected.offsetYMM * 1.005 + 0.4),
        4800,
      ),
      'longEdge',
      corrected,
    );
    expect(Math.abs(round2.measurement.residualOffsetYMM)).toBeLessThanOrEqual(0.2 * Math.abs(r1));
    expect(Math.abs(round2.measurement.residualScaleY - 1)).toBeLessThan(
      Math.abs(round1.measurement.residualScaleY - 1),
    );
  });

  it('uses the Swift detection caps', () => {
    expect([WIZARD_MAX_SIDE, VERIFICATION_MAX_SIDE]).toEqual([640, 1600]);
  });
});
