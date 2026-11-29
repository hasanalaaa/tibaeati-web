import {
  CALIBRATION_HORIZONTAL_REFERENCE_MM,
  CALIBRATION_VERTICAL_REFERENCE_MM,
} from '@/domain/calibration/sheet';
import { SolveError, looksScaled, validatedOverride } from '@/domain/calibration/solver';
import {
  OFFSET_LIMIT_MM,
  SCALE_MAX,
  SCALE_MIN,
  type CalibrationOverride,
} from '@/domain/models/printerState';

export { OFFSET_LIMIT_MM, SCALE_MAX, SCALE_MIN };

const ARABIC_INDIC_ZERO = 0x0660;
const EXTENDED_INDIC_ZERO = 0x06f0;

/** Accepts Latin and Arabic-Indic digits, `.`, `,` and `٫` as the decimal mark. */
export function parseDecimal(raw: string): number | undefined {
  const normalized = raw
    .trim()
    .replace(/[٠-٩۰-۹]/g, (d) => {
      const code = d.charCodeAt(0);
      return String(
        code >= EXTENDED_INDIC_ZERO ? code - EXTENDED_INDIC_ZERO : code - ARABIC_INDIC_ZERO,
      );
    })
    .replace(/[,٫]/g, '.');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(normalized)) return undefined;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : undefined;
}

/** DuplexCalibrationView.precisionField: scale is always limited to 0.97...1.03. */
export const clampScale = (value: number): number =>
  Math.min(Math.max(value, SCALE_MIN), SCALE_MAX);

const round4 = (value: number): number => Math.round(value * 10_000) / 10_000;

export interface Reading {
  /** Distance in mm, 0...15. */
  readonly horizontalMM: number;
  readonly verticalMM: number;
  /** Direction of the front mark relative to the back ruler's centre. */
  readonly isRight: boolean;
  readonly isDown: boolean;
  /** Printers whose duplex flip runs the opposite way. */
  readonly reverse: boolean;
}

/**
 * DuplexCalibrationView.apply: cancel the measured drift. Horizontal is mirrored by the duplex
 * flip, so it subtracts; vertical is not, so it adds. `reverse` flips both.
 */
export function applyReading(current: { x: number; y: number }, reading: Reading) {
  const sign = reading.reverse ? -1 : 1;
  const readingX = (reading.isRight ? reading.horizontalMM : -reading.horizontalMM) * sign;
  const readingY = (reading.isDown ? reading.verticalMM : -reading.verticalMM) * sign;
  return { x: round4(current.x - readingX), y: round4(current.y + readingY) };
}

/**
 * DuplexCalibrationView.calculateScaleCorrection for one axis. A correction beyond ±2 % means the
 * sheet was printed scaled (CAL-FIT): `scaled` is set and `value` must not be used.
 */
export function scaleFromMeasured(
  currentScale: number,
  referenceMM: number,
  measuredMM: number,
): { value: number; scaled: boolean } | undefined {
  if (!(measuredMM > 0)) return undefined;
  const raw = (currentScale * referenceMM) / measuredMM;
  return { value: round4(raw), scaled: looksScaled(raw) };
}

export const REFERENCE_WIDTH_MM = CALIBRATION_HORIZONTAL_REFERENCE_MM;
export const REFERENCE_HEIGHT_MM = CALIBRATION_VERTICAL_REFERENCE_MM;

/** Runs a candidate through the domain acceptance windows; out-of-range is rejected, never clipped. */
export function validateCalibration(candidate: {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
}): CalibrationOverride | undefined {
  try {
    const accepted = validatedOverride({
      offsetXMM: candidate.x,
      offsetYMM: candidate.y,
      scaleX: candidate.scaleX,
      scaleY: candidate.scaleY,
      measuredFrameWidthMM: REFERENCE_WIDTH_MM,
      measuredFrameHeightMM: REFERENCE_HEIGHT_MM,
      confidence: 1,
    });
    return { xMM: accepted.x, yMM: accepted.y, scaleX: accepted.scaleX, scaleY: accepted.scaleY };
  } catch (error) {
    if (error instanceof SolveError) return undefined;
    throw error;
  }
}
