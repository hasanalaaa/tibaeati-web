import { mergedOverrideValues, safetyAssessment } from './verificationMath';
import type { Proposal } from './verificationMath';

describe('VerificationMathTests', () => {
  it('testSafetyGatesMatchSupervisorLimitsVerbatim', () => {
    const proposal = (dx: number, dy: number, dsx: number, dsy: number): Proposal => ({
      newOffsetXMM: dx,
      newOffsetYMM: dy,
      newScaleX: 1 + dsx,
      newScaleY: 1 + dsy,
      baselineOffsetXMM: 0,
      baselineOffsetYMM: 0,
      baselineScaleX: 1,
      baselineScaleY: 1,
    });

    const inside = proposal(1.999, -1.999, 0.00999, 0.00999);
    expect(safetyAssessment(inside)).toEqual({ kind: 'applyDirectly' });

    const beyondOffset = proposal(2.001, 0, 0, 0);
    expect(safetyAssessment(beyondOffset)).toEqual({
      kind: 'needsExplicitConfirmation',
      reasons: ['offset>2mm'],
    });

    const beyondScale = proposal(0, 0, 0, 0.0101);
    expect(safetyAssessment(beyondScale)).toEqual({
      kind: 'needsExplicitConfirmation',
      reasons: ['scale>0.01'],
    });
  });

  it('testMergedValuesAlwaysPassThroughNormalizedWindows', () => {
    const proposal: Proposal = {
      newOffsetXMM: -20,
      newOffsetYMM: 20,
      newScaleX: 0.9,
      newScaleY: 1.12,
      baselineOffsetXMM: 0,
      baselineOffsetYMM: 0,
      baselineScaleX: 1,
      baselineScaleY: 1,
    };
    const merged = mergedOverrideValues(proposal);
    expect(merged.x).toBeGreaterThanOrEqual(-15);
    expect(merged.x).toBeLessThanOrEqual(15);
    expect(merged.y).toBeGreaterThanOrEqual(-15);
    expect(merged.y).toBeLessThanOrEqual(15);
    expect(merged.scaleX).toBeGreaterThanOrEqual(0.97);
    expect(merged.scaleX).toBeLessThanOrEqual(1.03);
    expect(merged.scaleY).toBeGreaterThanOrEqual(0.97);
    expect(merged.scaleY).toBeLessThanOrEqual(1.03);
  });
});
