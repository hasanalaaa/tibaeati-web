import type { Message } from '../messages';
import {
  PAPER_SIZES,
  applyMarginPreset,
  type MarginPreset,
  type ProjectSettings,
} from '../models/projectSettings';
import type { ColorLut } from './printColor';
import { BROTHER_DCP_T720DW_LUT } from './luts/brotherDCPT720DW';

export const PRINTER_BRANDS = [
  'brother',
  'canon',
  'hp',
  'epson',
  'xerox',
  'ricoh',
  'kyocera',
  'generic',
] as const;
export type PrinterBrand = (typeof PRINTER_BRANDS)[number];

export const PRINTER_PROFILE_IDS = [
  'brotherDCPT720DW',
  'brotherDCPSeries',
  'brotherMFCSeries',
  'brotherHLSeries',
  'brotherInkBenefit',
  'canonPixmaG3411',
  'canonPixmaGSeries',
  'canonPixmaTSSeries',
  'canonPixmaTRSeries',
  'canonMegaTank',
  'canonImageClass',
  'hpLaserJet',
  'hpSmartTank',
  'hpOfficeJet',
  'hpDeskJet',
  'epsonEcoTank',
  'epsonWorkForce',
  'xeroxVersaLink',
  'ricohIMSeries',
  'kyoceraEcosys',
  'genericLaser',
  'genericInkjet',
  'custom',
] as const;
export type PrinterProfileId = (typeof PRINTER_PROFILE_IDS)[number];

/** Default when nothing has been chosen yet (Swift `PrinterProfileStore` fallback). */
export const DEFAULT_PRINTER_PROFILE_ID: PrinterProfileId = 'brotherDCPT720DW';

export function isPrinterProfileId(value: string): value is PrinterProfileId {
  return (PRINTER_PROFILE_IDS as readonly string[]).includes(value);
}

export interface PrinterCalibration {
  readonly backOffsetXMM: number;
  readonly backOffsetYMM: number;
  readonly bleedMM: number;
  readonly safeAreaMM: number;
  readonly recommendedPreset: MarginPreset;
  readonly showCropMarks: boolean;
  readonly flipBackHorizontally: boolean;
  readonly flipBackVertically: boolean;
  readonly backScaleX: number;
  readonly backScaleY: number;
}

export interface PrinterProfile {
  readonly id: PrinterProfileId;
  readonly brand: PrinterBrand;
  readonly calibration: PrinterCalibration;
  /**
   * The family usually has no automatic two-sided printing, so output starts with the fronts
   * file / backs file flow. Only a default: each saved printer can say otherwise.
   */
  readonly manualDuplex: boolean;
  /** Measured colour profile, applied after the user's strip tone on every print; absent = none. */
  readonly colorLut?: ColorLut;
  /** ISO date the built-in values were measured on a real unit; absent = generic family values. */
  readonly measuredOn?: string;
}

// Every built-in profile prints crop marks, never flips the back and has unit back scale.
const profile = (
  id: PrinterProfileId,
  brand: PrinterBrand,
  backOffsetXMM: number,
  backOffsetYMM: number,
  bleedMM: number,
  safeAreaMM: number,
  recommendedPreset: MarginPreset,
  manualDuplex = false,
): PrinterProfile => ({
  id,
  brand,
  manualDuplex,
  calibration: {
    backOffsetXMM,
    backOffsetYMM,
    bleedMM,
    safeAreaMM,
    recommendedPreset,
    showCropMarks: true,
    flipBackHorizontally: false,
    flipBackVertically: false,
    backScaleX: 1,
    backScaleY: 1,
  },
});

export const PRINTER_PROFILES: Readonly<Record<PrinterProfileId, PrinterProfile>> = {
  brotherDCPT720DW: {
    // Back offset measured 2026-12-08 on the owner's unit: two automatic long-edge duplex sheets,
    // each side scanned at 1200 dpi, the other side located through the paper (show-through).
    // Uncorrected, the back lands 0.4-1.0 mm left and 1.0-1.3 mm up from the front; it also
    // turns 0.2-0.45 degrees per sheet, which an offset cannot remove.
    ...profile('brotherDCPT720DW', 'brother', 0.8, 1.2, 2.1, 3.2, 'printSafe'),
    // Colour measured 2026-12-08 on the same unit: 2320 patches printed one-sided on plain A4 at
    // High quality, scanned at 1200 dpi, inverted into a smooth 17^3 table by
    // ~/Desktop/الفحص/build_color_profile.py, then refined from two printed check sheets (closed loop). Untouched, the printer's greys come out cyan-blue,
    // shadows block up and highlights wash out (in-gamut colours off by 7 dE94 on average).
    colorLut: BROTHER_DCP_T720DW_LUT,
    measuredOn: '2026-12-08',
  },
  brotherDCPSeries: profile('brotherDCPSeries', 'brother', 0.1, -0.35, 2.0, 3.0, 'balanced'),
  brotherMFCSeries: profile('brotherMFCSeries', 'brother', 0.0, -0.3, 2.0, 3.0, 'balanced'),
  brotherHLSeries: profile('brotherHLSeries', 'brother', 0.0, -0.2, 1.8, 2.8, 'balanced'),
  brotherInkBenefit: profile('brotherInkBenefit', 'brother', 0.1, -0.35, 2.0, 3.0, 'printSafe'),
  // The G3411 and most G-series tank printers have no automatic duplex unit.
  canonPixmaG3411: profile('canonPixmaG3411', 'canon', 0.1, -0.4, 2.0, 3.0, 'printSafe', true),
  canonPixmaGSeries: profile('canonPixmaGSeries', 'canon', 0.1, -0.35, 1.9, 3.0, 'balanced', true),
  canonPixmaTSSeries: profile('canonPixmaTSSeries', 'canon', 0.0, -0.25, 1.8, 2.8, 'balanced'),
  canonPixmaTRSeries: profile('canonPixmaTRSeries', 'canon', 0.0, -0.25, 1.8, 2.8, 'balanced'),
  canonMegaTank: profile('canonMegaTank', 'canon', 0.1, -0.3, 1.9, 2.9, 'balanced'),
  canonImageClass: profile('canonImageClass', 'canon', 0.0, -0.15, 1.7, 2.7, 'compact'),
  hpLaserJet: profile('hpLaserJet', 'hp', 0.0, -0.2, 1.8, 2.8, 'compact'),
  hpSmartTank: profile('hpSmartTank', 'hp', 0.1, -0.3, 1.9, 3.0, 'balanced'),
  hpOfficeJet: profile('hpOfficeJet', 'hp', 0.0, -0.25, 1.8, 2.9, 'balanced'),
  hpDeskJet: profile('hpDeskJet', 'hp', 0.0, -0.25, 1.7, 2.8, 'balanced'),
  epsonEcoTank: profile('epsonEcoTank', 'epson', 0.1, -0.3, 1.9, 3.0, 'balanced'),
  epsonWorkForce: profile('epsonWorkForce', 'epson', 0.0, -0.2, 1.8, 2.8, 'balanced'),
  xeroxVersaLink: profile('xeroxVersaLink', 'xerox', 0.0, -0.1, 1.7, 2.7, 'compact'),
  ricohIMSeries: profile('ricohIMSeries', 'ricoh', 0.0, -0.15, 1.7, 2.7, 'compact'),
  kyoceraEcosys: profile('kyoceraEcosys', 'kyocera', 0.0, -0.1, 1.7, 2.7, 'compact'),
  genericLaser: profile('genericLaser', 'generic', 0.0, -0.15, 1.7, 2.7, 'compact'),
  genericInkjet: profile('genericInkjet', 'generic', 0.05, -0.3, 1.8, 2.8, 'balanced'),
  // Any printer not listed (PRN-2): neutral values until the user calibrates it.
  custom: profile('custom', 'generic', 0, 0, 2.0, 3.0, 'balanced'),
};

export const printerTitleKey = (id: PrinterProfileId): `printer.${PrinterProfileId}.title` =>
  `printer.${id}.title`;

export const printerSubtitleKey = (id: PrinterProfileId): `printer.${PrinterProfileId}.subtitle` =>
  `printer.${id}.subtitle`;

export const printerBrandTitleKey = (brand: PrinterBrand): `printerBrand.${PrinterBrand}` =>
  `printerBrand.${brand}`;

/** A user-measured duplex calibration that overrides a profile's built-in values. */
export interface MeasuredCalibration {
  readonly x: number;
  readonly y: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

const clampScale = (value: number): number => Math.min(Math.max(value, 0.97), 1.03);
const clampOffset = (value: number): number => Math.min(Math.max(value, -15), 15);

/**
 * The duplex values `applyPrinterProfile` writes, clamped like `normalizeSettings` so a stored
 * project compares equal to them. The Swift override store clamps scale on read.
 */
export function printerCalibrationValues(
  id: PrinterProfileId,
  measured?: MeasuredCalibration,
): MeasuredCalibration {
  const c = PRINTER_PROFILES[id].calibration;
  return {
    x: clampOffset(measured ? measured.x : c.backOffsetXMM),
    y: clampOffset(measured ? measured.y : c.backOffsetYMM),
    scaleX: clampScale(measured ? measured.scaleX : c.backScaleX),
    scaleY: clampScale(measured ? measured.scaleY : c.backScaleY),
  };
}

export function applyPrinterProfile(
  settings: ProjectSettings,
  id: PrinterProfileId,
  options: { readonly nickname?: string; readonly measured?: MeasuredCalibration } = {},
): ProjectSettings {
  const calibration = PRINTER_PROFILES[id].calibration;
  const values = printerCalibrationValues(id, options.measured);
  const next: ProjectSettings = {
    ...applyMarginPreset(settings, calibration.recommendedPreset),
    backOffsetXMM: values.x,
    backOffsetYMM: values.y,
    backScaleX: values.scaleX,
    backScaleY: values.scaleY,
    appliedCalibration: values,
    bleedMM: 0,
    safeAreaMM: calibration.safeAreaMM,
    flipBackHorizontally: calibration.flipBackHorizontally,
    flipBackVertically: calibration.flipBackVertically,
    appliedPrinterProfileID: id,
  };
  const nickname = options.nickname?.trim();
  if (nickname) next.printerNickname = nickname;
  else delete next.printerNickname;
  return next;
}

function appliedOrSelected(
  settings: ProjectSettings,
  selectedProfileId: PrinterProfileId,
): { readonly id: PrinterProfileId; readonly applied: boolean } {
  const applied = settings.appliedPrinterProfileID;
  return applied !== undefined && isPrinterProfileId(applied)
    ? { id: applied, applied: true }
    : { id: selectedProfileId, applied: false };
}

export function activePrinterDisplayName(
  settings: ProjectSettings,
  selectedProfileId: PrinterProfileId,
): Message {
  const { id, applied } = appliedOrSelected(settings, selectedProfileId);
  const title: Message = { key: printerTitleKey(id) };
  const nickname = settings.printerNickname;
  if (applied && nickname) {
    return { key: 'printer.nicknameWithModel', params: { nickname, printer: title } };
  }
  return title;
}

export function autoOptimizationSummary(
  settings: ProjectSettings,
  selectedProfileId: PrinterProfileId,
): Message {
  const { id } = appliedOrSelected(settings, selectedProfileId);
  return {
    key: 'settings.autoOptimizationSummary',
    params: {
      profile: { key: printerTitleKey(id) },
      paper: PAPER_SIZES[settings.paperSize].displayName,
    },
  };
}
