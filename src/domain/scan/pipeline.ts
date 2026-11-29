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

const A4: Size = { width: 210, height: 297 };

/** VerificationService.detectFrameMM: the whole photo is treated as an A4 page ruler. */
export function frameToPageMM(sheet: ScannedSheet & { readonly frame: Rect }): Rect {
  const kx = sheet.width / A4.width;
  const ky = sheet.height / A4.height;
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
): VerificationReport {
  if (!front.frame || !back.frame) throw new VerificationMathError({ kind: 'missingFrame' });
  const measurement = measure({
    frontFrameMM: frameToPageMM({ ...front, frame: front.frame }),
    backFrameMM: frameToPageMM({ ...back, frame: back.frame }),
    bindingEdge,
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
    pageSizeMM: A4,
  };
}

/**
 * CalibrationWizardViewModel.processScan: solve the sheet and gate it with `validatedOverride`.
 * Throws `SolveError` (frameNotFound / scaledPrint / outOfRange) instead of returning anything unsafe.
 */
export function solveSheet(sheet: ScannedSheet): {
  readonly solution: Solution;
  readonly accepted: ValidatedOverride;
} {
  if (!sheet.frame) throw new SolveError({ kind: 'frameNotFound' });
  const solution = solve({
    frameRectPx: sheet.frame,
    pageWidthPx: sheet.width,
    pageHeightPx: sheet.height,
  });
  if (looksScaled(solution.scaleX, solution.scaleY)) throw new SolveError({ kind: 'scaledPrint' });
  return { solution, accepted: validatedOverride(solution) };
}
