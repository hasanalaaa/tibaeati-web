/**
 * Solves printer feed calibration from a scanned test sheet (port of the pure
 * maths in CalibrationSolver.swift). Given the pixel rectangle of the known
 * 100 × 150 mm reference frame, it derives the actual px/mm scale of the print
 * and turns the drift into scale corrections. It never guesses: without a
 * usable frame it fails with an explicit reason.
 *
 * Frame detection on decoded images (detectReferenceFrame) is not part of this
 * module; it needs pixel data and lives with the image services.
 */

export type SolveFailure =
  /** No usable 100×150 mm frame was detected in the image. */
  | { readonly kind: 'frameNotFound' }
  /** The measured size implies a correction outside the protected window (offset ±15 mm, scale 0.97...1.03). */
  | { readonly kind: 'outOfRange'; readonly detail: string }
  /** CAL-FIT: the sheet was printed scaled (Fit to page), so it cannot calibrate anything. */
  | { readonly kind: 'scaledPrint' };

export class SolveError extends Error {
  readonly failure: SolveFailure;
  constructor(failure: SolveFailure) {
    super(failure.kind);
    this.name = 'SolveError';
    this.failure = failure;
  }
}

export interface Solution {
  readonly offsetXMM: number;
  readonly offsetYMM: number;
  readonly scaleX: number;
  readonly scaleY: number;
  /** The measured physical dimensions of the printed frame, in mm. */
  readonly measuredFrameWidthMM: number;
  readonly measuredFrameHeightMM: number;
  /** Confidence in [0, 1]; below `CONFIDENCE_THRESHOLD` callers must refuse. */
  readonly confidence: number;
}

export const CONFIDENCE_THRESHOLD = 0.55;

/**
 * CAL-FIT: healthy printers feed within about ±1.5 %, while "Fit to page" shrinks a sheet by 3–7 %.
 * A measured correction beyond ±2 % is therefore a scaled print and is refused, never calibrated in.
 * Typed values keep the wider 0.97...1.03 window (stored calibrations already rely on it).
 */
export const MAX_MEASURED_SCALE_DEVIATION = 0.02;

export const looksScaled = (...scales: readonly number[]): boolean =>
  // The epsilon keeps a correction of exactly 1.02 (0.020000000000000018 in floats) acceptable.
  scales.some((s) => Math.abs(s - 1) > MAX_MEASURED_SCALE_DEVIATION + 1e-9);

export interface ValidatedOverride {
  readonly x: number;
  readonly y: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

/**
 * Acceptance against the protected windows before any persistence. Out-of-range
 * results are rejected, never silently clipped.
 */
export function validatedOverride(solution: Solution): ValidatedOverride {
  if (!(solution.confidence >= CONFIDENCE_THRESHOLD)) {
    throw new SolveError({ kind: 'frameNotFound' });
  }
  const inScale = (v: number): boolean => v >= 0.97 && v <= 1.03;
  if (!inScale(solution.scaleX) || !inScale(solution.scaleY)) {
    throw new SolveError({
      kind: 'outOfRange',
      detail: `Scale ${solution.scaleX.toFixed(4)}/${solution.scaleY.toFixed(4)} outside 0.97–1.03`,
    });
  }
  const inOffset = (v: number): boolean => v >= -15 && v <= 15;
  if (!inOffset(solution.offsetXMM) || !inOffset(solution.offsetYMM)) {
    throw new SolveError({
      kind: 'outOfRange',
      detail: `Offset ${solution.offsetXMM.toFixed(2)}/${solution.offsetYMM.toFixed(2)} mm outside ±15`,
    });
  }
  return {
    x: solution.offsetXMM,
    y: solution.offsetYMM,
    scaleX: solution.scaleX,
    scaleY: solution.scaleY,
  };
}
