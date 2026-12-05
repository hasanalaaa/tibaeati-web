import type { Translate } from '@/app/i18n';
import { CaptureError } from '@/domain/calibration/paperMarks';
import { formatFixed, formatTrimmed } from '@/domain/format';
import { DriftError } from '@/domain/verification/drift';
import { proposalDeltas } from '@/domain/verification/verificationMath';
import type { Proposal } from '@/domain/verification/verificationMath';

/** Swift `"%+.2f"`. */
export const signed = (value: number, digits = 2): string =>
  `${value >= 0 ? '+' : ''}${formatFixed(value, digits)}`;

/** Wizard `trim(v)`: integer text when whole, else two decimals. */
export const trim = (value: number): string => formatTrimmed(value, 2);

/** One explicit sentence per refusal of the sheet measurement, never a guess. */
export function measureFailureText(t: Translate, error: unknown): string {
  if (error instanceof CaptureError) {
    return t(error.failure === 'paperTilted' ? 'capture.err.tilted' : 'capture.err.marks');
  }
  if (error instanceof DriftError) {
    return t(
      error.failure === 'scaledPrint' ? 'calibration.scaledPrint' : 'verify.err.lowConfidence',
    );
  }
  return t('verify.err.unexpected');
}

/** MatchVerificationViewModel.confirmationPromptText. */
export function confirmationText(t: Translate, proposal: Proposal): string {
  const d = proposalDeltas(proposal);
  return t('verify.confirm.body', { dx: signed(d.deltaOffsetXMM), dy: signed(d.deltaOffsetYMM) });
}
