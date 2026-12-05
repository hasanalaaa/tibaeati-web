import { SolveError, validatedOverride } from './solver';
import type { Solution, SolveFailure } from './solver';

function failureOf(fn: () => unknown): SolveFailure {
  try {
    fn();
  } catch (error) {
    if (error instanceof SolveError) return error.failure;
    throw error;
  }
  throw new Error('expected a SolveError');
}

function solution(
  over: Partial<{
    scaleX: number;
    scaleY: number;
    offsetXMM: number;
    offsetYMM: number;
    confidence: number;
  }> = {},
): Solution {
  return {
    offsetXMM: over.offsetXMM ?? 0,
    offsetYMM: over.offsetYMM ?? 0,
    scaleX: over.scaleX ?? 1,
    scaleY: over.scaleY ?? 1,
    measuredFrameWidthMM: 100,
    measuredFrameHeightMM: 150,
    confidence: over.confidence ?? 1,
  };
}

describe('validatedOverride (CalibrationSolverTests)', () => {
  it('testValidatedOverrideAcceptsExactWindowBoundaries', () => {
    expect(() => validatedOverride(solution({ scaleX: 0.97, scaleY: 1.03 }))).not.toThrow();
    expect(() => validatedOverride(solution({ offsetXMM: -15, offsetYMM: 15 }))).not.toThrow();
  });

  it('testValidatedOverrideRejectsScaleOutsideProtectedWindow', () => {
    const failure = failureOf(() => validatedOverride(solution({ scaleX: 1.0301 })));
    if (failure.kind !== 'outOfRange') throw new Error('expected .outOfRange');
    expect(failure.detail).toContain('0.97');
    expect(() => validatedOverride(solution({ scaleY: 0.9699 }))).toThrow(SolveError);
  });

  it('testValidatedOverrideRejectsOffsetOutsideFifteenMillimetres', () => {
    expect(failureOf(() => validatedOverride(solution({ offsetXMM: 15.01 }))).kind).toBe(
      'outOfRange',
    );
    expect(() => validatedOverride(solution({ offsetYMM: -15.5 }))).toThrow(SolveError);
  });

  it('testValidatedOverrideRefusesLowConfidence', () => {
    expect(() => validatedOverride(solution({ confidence: 0.3 }))).toThrow(SolveError);
  });
});
