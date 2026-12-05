import { createTranslator } from '@/app/i18n';
import { CaptureError } from '@/domain/calibration/paperMarks';
import { DriftError } from '@/domain/verification/drift';
import { confirmationText, measureFailureText, signed } from './scanText';

const ar = createTranslator('ar');

describe('measurement texts', () => {
  it('maps every refusal to its own message and unknown errors to "unexpected"', () => {
    expect(measureFailureText(ar, new CaptureError('paperTilted'))).toBe(ar('capture.err.tilted'));
    expect(measureFailureText(ar, new CaptureError('marksNotFound'))).toBe(ar('capture.err.marks'));
    expect(measureFailureText(ar, new DriftError('scaledPrint'))).toBe(
      ar('calibration.scaledPrint'),
    );
    expect(measureFailureText(ar, new DriftError('lowConfidence'))).toContain('لا يُقترح أي تصحيح');
    expect(measureFailureText(ar, new Error('boom'))).toBe(ar('verify.err.unexpected'));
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
