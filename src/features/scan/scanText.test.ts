import { createTranslator } from '@/app/i18n';
import { SolveError } from '@/domain/calibration/solver';
import { VerificationMathError } from '@/domain/verification/verificationMath';
import { confirmationText, signed, verificationFailureText, wizardFailureText } from './scanText';

const ar = createTranslator('ar');

describe('match verification texts (MatchVerificationViewModelTests)', () => {
  it('testViewModelSurfacesLowConfidenceRefusalWithoutProposal', () => {
    const text = verificationFailureText(
      ar,
      new VerificationMathError({ kind: 'lowConfidence', confidence: 0.3 }),
    );
    expect(text).toContain('لا يُنتج أي اقتراح');
    expect(text).toContain('30%');
  });

  it('maps every refusal to its own message and unknown errors to "unexpected"', () => {
    expect(
      verificationFailureText(ar, new VerificationMathError({ kind: 'missingFrame' })),
    ).toContain('100 × 150');
    expect(verificationFailureText(ar, new Error('boom'))).toBe(ar('verify.err.unexpected'));
  });

  it('states the signed deltas in the confirmation prompt', () => {
    const text = confirmationText(ar, {
      newOffsetXMM: -3,
      newOffsetYMM: 0.25,
      newScaleX: 1,
      newScaleY: 1,
      baselineOffsetXMM: 0,
      baselineOffsetYMM: 0,
      baselineScaleX: 1,
      baselineScaleY: 1,
    });
    expect(text).toContain('ΔX -3.00 مم');
    expect(text).toContain('ΔY +0.25 مم');
    expect(signed(0)).toBe('+0.00');
  });
});

describe('wizard texts (CalibrationWizardViewModelTests)', () => {
  it('names out-of-range detail and falls back to frame-not-found', () => {
    expect(
      wizardFailureText(ar, new SolveError({ kind: 'outOfRange', detail: 'Scale 0.9400/1.0000' })),
    ).toContain('Scale 0.9400/1.0000');
    expect(wizardFailureText(ar, new SolveError({ kind: 'frameNotFound' }))).toBe(
      ar('wizard.fail.frameNotFound'),
    );
  });
});
