import { SolveError, looksScaled, solve, validatedOverride } from '../calibration/solver';
import type { Solution, ValidatedOverride } from '../calibration/solver';
import type { Rect, Size } from '../geometry';
import type { DuplexBindingEdge, DuplexCalibrationTransform } from '../models/projectSettings';
import {
  VerificationMathError,
  measure,
  mergedOverrideValues,
  propose,
  safetyAssessment,
} from '../verification/verificationMath';
import type {
  Measurement,
  MergedOverrideValues,
  Proposal,
  SafetyGate,
} from '../verification/verificationMath';

/** A photo of a printed sheet after frame detection, in its own pixel space. */
export interface ScannedSheet {
  readonly frame: Rect | null;
  readonly width: number;
  readonly height: number;
}

/**
 * VerificationService.detectFrameMM: the whole photo is the page, so its edges are the ruler.
 * CAL-PAPER: `paperMM` is the paper the sheet was printed on, never an assumed A4.
 */
export function frameToPageMM(sheet: ScannedSheet & { readonly frame: Rect }, paperMM: Size): Rect {
  const kx = sheet.width / paperMM.width;
  const ky = sheet.height / paperMM.height;
  const { frame } = sheet;
  return { x: frame.x / kx, y: frame.y / ky, width: frame.width / kx, height: frame.height / ky };
}

export interface VerificationReport {
  readonly measurement: Measurement;
  readonly proposal: Proposal;
  readonly safetyGate: SafetyGate;
  readonly mergedValues: MergedOverrideValues;
  readonly pageSizeMM: Size;
}

/**
 * VerificationService.verify on two detected sheets. Throws `VerificationMathError` (missingFrame,
 * implausibleGeometry, lowConfidence, scaledPrint). D16: the caller passes the project's binding edge.
 */
export function verifySheets(
  front: ScannedSheet,
  back: ScannedSheet,
  bindingEdge: DuplexBindingEdge,
  active: DuplexCalibrationTransform,
  paperMM: Size,
): VerificationReport {
  if (!front.frame || !back.frame) throw new VerificationMathError({ kind: 'missingFrame' });
  const measurement = measure({
    frontFrameMM: frameToPageMM({ ...front, frame: front.frame }, paperMM),
    backFrameMM: frameToPageMM({ ...back, frame: back.frame }, paperMM),
    bindingEdge,
    pageSizeMM: paperMM,
    detectorConfidence: 1,
  });
  const proposal = propose(active, measurement);
  if (looksScaled(proposal.newScaleX, proposal.newScaleY)) {
    throw new VerificationMathError({ kind: 'scaledPrint' });
  }
  return {
    measurement,
    proposal,
    safetyGate: safetyAssessment(proposal),
    mergedValues: mergedOverrideValues(proposal),
    pageSizeMM: paperMM,
  };
}

/**
 * CalibrationWizardViewModel.processScan: solve the sheet and gate it with `validatedOverride`.
 * Throws `SolveError` (frameNotFound / scaledPrint / outOfRange) instead of returning anything unsafe.
 */
export function solveSheet(
  sheet: ScannedSheet,
  paperMM: Size,
): {
  readonly solution: Solution;
  readonly accepted: ValidatedOverride;
} {
  if (!sheet.frame) throw new SolveError({ kind: 'frameNotFound' });
  const solution = solve({
    frameRectPx: sheet.frame,
    pageWidthPx: sheet.width,
    pageHeightPx: sheet.height,
    expectedPageWidthMM: paperMM.width,
    expectedPageHeightMM: paperMM.height,
  });
  if (looksScaled(solution.scaleX, solution.scaleY)) throw new SolveError({ kind: 'scaledPrint' });
  return { solution, accepted: validatedOverride(solution) };
}
