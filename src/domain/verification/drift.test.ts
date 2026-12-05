import { calibratePoint, frontMarks, mirrorPoint } from '../calibration/marks';
import type { DuplexBindingEdge, DuplexCalibrationTransform } from '../models/projectSettings';
import type { XY } from '../scan/perspective';
import { DriftError, driftReport, sheetCorrection, type SideMarks } from './drift';

const A4 = { width: 210, height: 297 };

interface Feed {
  readonly sx: number;
  readonly sy: number;
  readonly ux: number;
  readonly uy: number;
}

const feed =
  (f: Feed) =>
  ([x, y]: XY): XY => [
    A4.width / 2 + (x - A4.width / 2) * f.sx + f.ux,
    A4.height / 2 + (y - A4.height / 2) * f.sy + f.uy,
  ];

const four = (p: XY[]): SideMarks => [
  p[0] ?? [0, 0],
  p[1] ?? [0, 0],
  p[2] ?? [0, 0],
  p[3] ?? [0, 0],
];

/** A printed sheet: front through its feed; back mirrored, calibrated, then through its feed. */
function printSheet(
  edge: DuplexBindingEdge,
  cal: DuplexCalibrationTransform,
  frontFeed: Feed,
  backFeed: Feed,
) {
  const nominal = frontMarks(A4).marks;
  return {
    front: four(nominal.map(feed(frontFeed))),
    back: four(
      nominal.map((p) => feed(backFeed)(calibratePoint(mirrorPoint(p, A4, edge), A4, cal))),
    ),
  };
}

const identity = { offsetXMM: 0, offsetYMM: 0, scaleX: 1, scaleY: 1 };
const frontFeed = { sx: 1.004, sy: 0.997, ux: 0.6, uy: -0.4 };
const backFeed = { sx: 0.996, sy: 1.006, ux: -1.3, uy: 1.1 };

describe('sheetCorrection', () => {
  for (const edge of ['longEdge', 'shortEdge'] as const) {
    it(`puts the reprinted back exactly on the front (${edge})`, () => {
      const old = { offsetXMM: 0.8, offsetYMM: -0.5, scaleX: 1.002, scaleY: 0.999 };
      const { front, back } = printSheet(edge, old, frontFeed, backFeed);
      const c = sheetCorrection(front, back, A4, edge, old);
      expect(c.misalignmentMM).toBeGreaterThan(1);
      const fixed = {
        offsetXMM: c.offsetXMM,
        offsetYMM: c.offsetYMM,
        scaleX: c.scaleX,
        scaleY: c.scaleY,
      };
      const reprint = printSheet(edge, fixed, frontFeed, backFeed);
      reprint.back.forEach(([x, y], i) => {
        const [fx, fy] = mirrorPoint(reprint.front[i] ?? [0, 0], A4, edge);
        expect(x).toBeCloseTo(fx, 9);
        expect(y).toBeCloseTo(fy, 9);
      });
    });
  }

  it('refuses a scaled sheet and an inconsistent capture', () => {
    const scaled = printSheet('longEdge', identity, { ...frontFeed, sx: 0.95 }, backFeed);
    expect(() => sheetCorrection(scaled.front, scaled.back, A4, 'longEdge', identity)).toThrow(
      new DriftError('scaledPrint'),
    );
    const { front, back } = printSheet('longEdge', identity, frontFeed, backFeed);
    const [a, b, c, d] = back;
    const bad: SideMarks = [[a[0] + 2.5, a[1] - 2], b, c, d];
    expect(() => sheetCorrection(front, bad, A4, 'longEdge', identity)).toThrow(
      new DriftError('lowConfidence'),
    );
  });
});

describe('driftReport', () => {
  const sheet = (ux: number) => {
    const { front, back } = printSheet('longEdge', identity, frontFeed, { ...backFeed, ux });
    return sheetCorrection(front, back, A4, 'longEdge', identity);
  };

  it('moves 75 % of the way to the mean correction of the sheets', () => {
    const a = sheet(-1.2);
    const b = sheet(-1.4);
    const report = driftReport([a, b], A4, identity);
    expect(report.spreadMM).toBeCloseTo(Math.abs(a.offsetXMM - b.offsetXMM) / Math.SQRT2, 6);
    expect(report.proposal?.newOffsetXMM).toBeCloseTo(0.75 * ((a.offsetXMM + b.offsetXMM) / 2), 9);
    expect(report.proposal?.baselineScaleX).toBe(1);
  });

  it('proposes nothing inside the deadband', () => {
    const near = { sx: 1, sy: 1, ux: 0.1, uy: -0.1 };
    const one = printSheet('longEdge', identity, near, { ...near, ux: 0.2 });
    const c = sheetCorrection(one.front, one.back, A4, 'longEdge', identity);
    const report = driftReport([c, c], A4, identity);
    expect(report.deadbandMM).toBe(0.3);
    expect(report.proposal).toBeUndefined();
  });

  it('a wide spread widens the deadband', () => {
    const report = driftReport([sheet(-0.2), sheet(-1.4)], A4, identity);
    expect(report.deadbandMM).toBeGreaterThan(1.5);
    expect(report.proposal).toBeUndefined();
  });
});
