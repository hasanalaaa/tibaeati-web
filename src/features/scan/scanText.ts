import type { Translate } from '@/app/i18n';
import { SolveError } from '@/domain/calibration/solver';
import { formatFixed, formatTrimmed } from '@/domain/format';
import { VerificationMathError, proposalDeltas } from '@/domain/verification/verificationMath';
import type { Proposal } from '@/domain/verification/verificationMath';

/** Swift `"%+.2f"`. */
export const signed = (value: number, digits = 2): string =>
  `${value >= 0 ? '+' : ''}${formatFixed(value, digits)}`;

/** Wizard `trim(v)`: integer text when whole, else two decimals. */
export const trim = (value: number): string => formatTrimmed(value, 2);

/** MatchVerificationViewModel.message: one explicit sentence per refusal, never a guess. */
export function verificationFailureText(t: Translate, error: unknown): string {
  if (error instanceof VerificationMathError) {
    const f = error.failure;
    switch (f.kind) {
      case 'missingFrame':
        return t('verify.err.missingFrame');
      case 'lowConfidence':
        return t('verify.err.lowConfidence', { percent: formatFixed(f.confidence * 100, 0) });
      case 'implausibleGeometry':
        return t('verify.err.implausible', { detail: f.detail });
      case 'scaledPrint':
        return t('calibration.scaledPrint');
    }
  }
  return t('verify.err.unexpected');
}

/** MatchVerificationViewModel.confirmationPromptText. */
export function confirmationText(t: Translate, proposal: Proposal): string {
  const d = proposalDeltas(proposal);
  return t('verify.confirm.body', { dx: signed(d.deltaOffsetXMM), dy: signed(d.deltaOffsetYMM) });
}

/** CalibrationWizardView rejected-state message. */
export function wizardFailureText(t: Translate, error: unknown): string {
  if (error instanceof SolveError && error.failure.kind === 'scaledPrint') {
    return t('calibration.scaledPrint');
  }
  if (error instanceof SolveError && error.failure.kind === 'outOfRange') {
    return t('wizard.fail.outOfRange', { detail: error.failure.detail });
  }
  return t('wizard.fail.frameNotFound');
}
