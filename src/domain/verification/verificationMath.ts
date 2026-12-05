import { normalizeDuplexCalibration as normalizeCalibration } from '../models/projectSettings';

/**
 * Safety gate and window clamp for a proposed duplex correction (VER-2's drift.ts proposes it).
 */
export interface Proposal {
  readonly newOffsetXMM: number;
  readonly newOffsetYMM: number;
  readonly newScaleX: number;
  readonly newScaleY: number;
  /** Baseline (active) values the proposal was computed against. */
  readonly baselineOffsetXMM: number;
  readonly baselineOffsetYMM: number;
  readonly baselineScaleX: number;
  readonly baselineScaleY: number;
}

export interface ProposalDeltas {
  readonly deltaOffsetXMM: number;
  readonly deltaOffsetYMM: number;
  readonly scaleChangeX: number;
  readonly scaleChangeY: number;
}

export function proposalDeltas(p: Proposal): ProposalDeltas {
  return {
    deltaOffsetXMM: p.newOffsetXMM - p.baselineOffsetXMM,
    deltaOffsetYMM: p.newOffsetYMM - p.baselineOffsetYMM,
    scaleChangeX: Math.abs(p.newScaleX - p.baselineScaleX),
    scaleChangeY: Math.abs(p.newScaleY - p.baselineScaleY),
  };
}

/** Supervisor gates: corrections beyond these need the user's explicit confirmation. */
export const OFFSET_CONFIRMATION_LIMIT_MM = 2;
export const SCALE_CONFIRMATION_LIMIT = 0.01;

export type SafetyGate =
  | { readonly kind: 'applyDirectly' }
  | { readonly kind: 'needsExplicitConfirmation'; readonly reasons: readonly string[] };

/** |Δoffset| > 2 mm or |Δscale| > 0.01 requires explicit confirmation; boundary values apply directly. */
export function safetyAssessment(proposal: Proposal): SafetyGate {
  const d = proposalDeltas(proposal);
  const reasons: string[] = [];
  if (
    Math.abs(d.deltaOffsetXMM) > OFFSET_CONFIRMATION_LIMIT_MM ||
    Math.abs(d.deltaOffsetYMM) > OFFSET_CONFIRMATION_LIMIT_MM
  ) {
    reasons.push('offset>2mm');
  }
  if (d.scaleChangeX > SCALE_CONFIRMATION_LIMIT || d.scaleChangeY > SCALE_CONFIRMATION_LIMIT) {
    reasons.push('scale>0.01');
  }
  return reasons.length === 0
    ? { kind: 'applyDirectly' }
    : { kind: 'needsExplicitConfirmation', reasons };
}

export interface MergedOverrideValues {
  readonly x: number;
  readonly y: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

/** The proposal's values always pass through `normalizeCalibration`, keeping the protected windows intact. */
export function mergedOverrideValues(proposal: Proposal): MergedOverrideValues {
  const n = normalizeCalibration({
    offsetXMM: proposal.newOffsetXMM,
    offsetYMM: proposal.newOffsetYMM,
    scaleX: proposal.newScaleX,
    scaleY: proposal.newScaleY,
  });
  return { x: n.offsetXMM, y: n.offsetYMM, scaleX: n.scaleX, scaleY: n.scaleY };
}
