import { frontMarks, mirrorPoint } from '../calibration/marks';
import { MAX_MEASURED_SCALE_DEVIATION } from '../calibration/solver';
import type { Size } from '../geometry';
import {
  normalizeDuplexCalibration,
  type DuplexBindingEdge,
  type DuplexCalibrationTransform,
} from '../models/projectSettings';
import type { XY } from '../scan/perspective';
import type { Proposal } from './verificationMath';

/**
 * VER-2 (plan §5.13): front/back drift from the marks of printed calibration sheets. Each side's
 * marks are in ITS OWN paper's millimetres; the front is mirrored about the binding axis into the
 * back page, and the drift is back − front there. The sides are never pulled onto nominal marks:
 * nominal positions only parametrise the per-axis fit.
 *
 * Per axis, about the page centre c, both sides are fitted against the ideal back positions q:
 *   mirrored front f′ = γ·(q − c) + c + δ      back b = α·(q − c) + c + β
 * With the back printed through calibration (S, t) and a feed drift (e, u): α = e·S, β = e·t + u.
 * The calibration that puts the back on the front is S′ = γ·S/α, t′ = t + (δ − β)/e.
 */
export type DriftFailure =
  /** The marks do not sit on a consistent grid: a bad capture, not a fact. */
  | 'lowConfidence'
  /** CAL-FIT: a side was printed scaled (Fit to page). */
  | 'scaledPrint';

export class DriftError extends Error {
  readonly failure: DriftFailure;
  constructor(failure: DriftFailure) {
    super(failure);
    this.name = 'DriftError';
    this.failure = failure;
  }
}

export type SideMarks = readonly [XY, XY, XY, XY];

/** One sheet's full correction (what would put this sheet's back exactly on its front). */
export interface SheetCorrection {
  readonly offsetXMM: number;
  readonly offsetYMM: number;
  readonly scaleX: number;
  readonly scaleY: number;
  /** Largest back-to-front mark distance on this sheet, in mm. */
  readonly misalignmentMM: number;
}

/** Mark positions off the fitted grid beyond this mean a bad capture. */
export const MAX_FIT_RMS_MM = 0.5;
/** Apply this share of the measured correction: one noisy sheet set cannot overshoot. */
export const CORRECTION_GAIN = 0.75;
/** Below max(this, 2 × sheet-to-sheet spread) nothing is proposed. */
export const MIN_DEADBAND_MM = 0.3;
export const MIN_SHEETS = 2;
/** Stored with each verification record (plan §5.13 history). */
export const DRIFT_ENGINE = 'ver-2';

function fitAxis(q: readonly number[], m: readonly number[], c: number) {
  const n = q.length;
  const xs = q.map((v) => v - c);
  const ys = m.map((v) => v - c);
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let sxx = 0;
  let sxy = 0;
  xs.forEach((x, i) => {
    sxx += (x - mx) ** 2;
    sxy += (x - mx) * ((ys[i] ?? 0) - my);
  });
  const scale = sxy / sxx;
  const offset = my - scale * mx;
  const residuals = xs.map((x, i) => (ys[i] ?? 0) - (scale * x + offset));
  return { scale, offset, residuals };
}

export function sheetCorrection(
  front: SideMarks,
  back: SideMarks,
  paper: Size,
  edge: DuplexBindingEdge,
  current: DuplexCalibrationTransform,
): SheetCorrection {
  const cal = normalizeDuplexCalibration(current);
  const ideal = frontMarks(paper).marks.map((p) => mirrorPoint(p, paper, edge));
  const mirrored = front.map((p) => mirrorPoint(p, paper, edge));
  const residuals: number[] = [];
  const axis = (k: 0 | 1, s: number, t: number) => {
    const c = (k === 0 ? paper.width : paper.height) / 2;
    const q = ideal.map((p) => p[k]);
    const f = fitAxis(
      q,
      mirrored.map((p) => p[k]),
      c,
    );
    const b = fitAxis(
      q,
      back.map((p) => p[k]),
      c,
    );
    residuals.push(...f.residuals, ...b.residuals);
    const feed = b.scale / s;
    if ([f.scale, feed].some((v) => Math.abs(v - 1) > MAX_MEASURED_SCALE_DEVIATION + 1e-9)) {
      throw new DriftError('scaledPrint');
    }
    return { scale: (f.scale * s) / b.scale, offset: t + (f.offset - b.offset) / feed };
  };
  const x = axis(0, cal.scaleX, cal.offsetXMM);
  const y = axis(1, cal.scaleY, cal.offsetYMM);
  const rms = Math.sqrt(residuals.reduce((s, r) => s + r * r, 0) / residuals.length);
  if (!(rms <= MAX_FIT_RMS_MM)) throw new DriftError('lowConfidence');
  const misalignmentMM = Math.max(
    ...back.map(([bx, by], i) => {
      const [fx = 0, fy = 0] = mirrored[i] ?? [];
      return Math.hypot(bx - fx, by - fy);
    }),
  );
  return {
    offsetXMM: x.offset,
    offsetYMM: y.offset,
    scaleX: x.scale,
    scaleY: y.scale,
    misalignmentMM,
  };
}

export interface DriftReport {
  /** Mean back-to-front misalignment over the sheets, in mm. */
  readonly driftMM: number;
  /** Sheet-to-sheet spread (sample SD, scale terms taken at the page edge), in mm. */
  readonly spreadMM: number;
  readonly deadbandMM: number;
  /** Absent when the change would sit inside the deadband: nothing to apply. */
  readonly proposal?: Proposal;
}

const mean = (v: readonly number[]) => v.reduce((s, x) => s + x, 0) / v.length;
const sd = (v: readonly number[]) => {
  const m = mean(v);
  return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1));
};

/** Averages ≥ 2 sheets and proposes 75 % of the way to the mean correction, outside the deadband. */
export function driftReport(
  sheets: readonly SheetCorrection[],
  paper: Size,
  current: DuplexCalibrationTransform,
): DriftReport {
  if (sheets.length < MIN_SHEETS) throw new RangeError(`need ${MIN_SHEETS} sheets`);
  const cal = normalizeDuplexCalibration(current);
  const hw = paper.width / 2;
  const hh = paper.height / 2;
  const pick = (f: (s: SheetCorrection) => number) => sheets.map(f);
  const spreadMM = Math.max(
    sd(pick((s) => s.offsetXMM)),
    sd(pick((s) => s.offsetYMM)),
    sd(pick((s) => s.scaleX)) * hw,
    sd(pick((s) => s.scaleY)) * hh,
  );
  const target = {
    offsetXMM: mean(pick((s) => s.offsetXMM)),
    offsetYMM: mean(pick((s) => s.offsetYMM)),
    scaleX: mean(pick((s) => s.scaleX)),
    scaleY: mean(pick((s) => s.scaleY)),
  };
  const change = Math.max(
    Math.abs(target.offsetXMM - cal.offsetXMM),
    Math.abs(target.offsetYMM - cal.offsetYMM),
    Math.abs(target.scaleX - cal.scaleX) * hw,
    Math.abs(target.scaleY - cal.scaleY) * hh,
  );
  const deadbandMM = Math.max(MIN_DEADBAND_MM, 2 * spreadMM);
  const driftMM = mean(pick((s) => s.misalignmentMM));
  if (change < deadbandMM) return { driftMM, spreadMM, deadbandMM };
  const step = (from: number, to: number) => from + CORRECTION_GAIN * (to - from);
  return {
    driftMM,
    spreadMM,
    deadbandMM,
    proposal: {
      newOffsetXMM: step(cal.offsetXMM, target.offsetXMM),
      newOffsetYMM: step(cal.offsetYMM, target.offsetYMM),
      newScaleX: step(cal.scaleX, target.scaleX),
      newScaleY: step(cal.scaleY, target.scaleY),
      baselineOffsetXMM: cal.offsetXMM,
      baselineOffsetYMM: cal.offsetYMM,
      baselineScaleX: cal.scaleX,
      baselineScaleY: cal.scaleY,
    },
  };
}
