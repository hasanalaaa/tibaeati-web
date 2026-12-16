import { z } from '@/lib/validation';
import {
  DEFAULT_PRINTER_PROFILE_ID,
  PRINTER_PROFILES,
  isPrinterProfileId,
  type MeasuredCalibration,
  type PrinterProfileId,
} from '../printers/profiles';
import type { ColorLut, PrintColor } from '../printers/printColor';
import { ToneAdjustmentSchema, type ToneAdjustment } from '../printers/tone';
import { PAPER_SIZE_IDS, type PaperSizeOption } from './projectSettings';

export const PRINTER_STATE_SCHEMA_VERSION = 1;

/** Measured duplex correction for one printer profile (Swift PrintersFile.CalibrationOverride). */
export const CalibrationOverrideSchema = z.object({
  xMM: z.number(),
  yMM: z.number(),
  scaleX: z.number(),
  scaleY: z.number(),
});
export type CalibrationOverride = z.output<typeof CalibrationOverrideSchema>;

/** PRN-AREA: what the printer cannot print, read by the user off the sheet's edge rulers. */
export const PRINTABLE_MARGIN_LIMIT_MM = 15;
const margin = z.number().min(0).max(PRINTABLE_MARGIN_LIMIT_MM);
export const PrintableMarginsSchema = z.object({
  topMM: margin,
  rightMM: margin,
  bottomMM: margin,
  leftMM: margin,
});
export type PrintableMargins = z.output<typeof PrintableMarginsSchema>;

/** VER-2: one verification run on a printer (plan §5.13). */
export const VerificationRecordSchema = z.object({
  at: z.iso.datetime(),
  /** Which measuring code produced it, so later engines can discount old entries. */
  engine: z.string(),
  sheets: z.number().int().positive(),
  driftMM: z.number(),
  spreadMM: z.number(),
  /** The calibration saved from this run; absent when nothing was applied. */
  applied: CalibrationOverrideSchema.optional(),
});
export type VerificationRecord = z.output<typeof VerificationRecordSchema>;
export const VERIFICATION_HISTORY_LIMIT = 20;

/** One printer the user saved (SPEC X3): a built-in profile, an optional nickname, its own calibration. */
export const SavedPrinterSchema = z.object({
  id: z.string().min(1),
  profileId: z.string(),
  nickname: z.string(),
  calibration: CalibrationOverrideSchema.optional(),
  /** PRN-2: set when the user says whether it prints both sides itself; absent = profile default. */
  manualDuplex: z.boolean().optional(),
  /** VER-2: newest last, at most `VERIFICATION_HISTORY_LIMIT`. */
  verificationHistory: z.array(VerificationRecordSchema).optional(),
  printableMarginsMM: PrintableMarginsSchema.optional(),
  /** COLOR: the tone the user picked from the printed strip, per paper size. */
  toneByPaper: z.partialRecord(z.enum(PAPER_SIZE_IDS), ToneAdjustmentSchema).optional(),
  createdAt: z.iso.datetime(),
});
export type SavedPrinter = z.output<typeof SavedPrinterSchema>;

/**
 * `selectedProfileId`, `nickname` and `calibrationOverrides[selectedProfileId]` always mirror the
 * active saved printer, so code written against the Swift shape (`applyPrinterProfile` with
 * `measured`) keeps working. The transitions below are the only writers of that mirror.
 */
export const PrinterStateSchema = z.object({
  schemaVersion: z.literal(PRINTER_STATE_SCHEMA_VERSION),
  selectedProfileId: z.string().optional(),
  nickname: z.string().optional(),
  calibrationOverrides: z.record(z.string(), CalibrationOverrideSchema).default({}),
  savedPrinters: z.array(SavedPrinterSchema).default([]),
  activePrinterId: z.string().optional(),
});
export type PrinterState = z.output<typeof PrinterStateSchema>;

export const defaultPrinterState = (): PrinterState => ({
  schemaVersion: PRINTER_STATE_SCHEMA_VERSION,
  calibrationOverrides: {},
  savedPrinters: [],
});

/** Protected windows, identical to `validatedOverride` and `normalizeDuplexCalibration`. */
export const OFFSET_LIMIT_MM = 15;
export const SCALE_MIN = 0.97;
export const SCALE_MAX = 1.03;

const clampScale = (v: number): number => Math.min(Math.max(v, SCALE_MIN), SCALE_MAX);

export function activePrinter(state: PrinterState): SavedPrinter | undefined {
  return state.savedPrinters.find((p) => p.id === state.activePrinterId);
}

function withoutKey<V>(record: Readonly<Record<string, V>>, key: string): Record<string, V> {
  return Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
}

/** Writes the active printer into the Swift-shaped fields; clears them when nothing is active. */
function mirrorActive(state: PrinterState): PrinterState {
  const active = activePrinter(state);
  if (!active) {
    const { selectedProfileId: _p, nickname: _n, activePrinterId: _a, ...rest } = state;
    return rest;
  }
  const overrides = withoutKey(state.calibrationOverrides, active.profileId);
  if (active.calibration) overrides[active.profileId] = active.calibration;
  return {
    ...state,
    selectedProfileId: active.profileId,
    nickname: active.nickname,
    calibrationOverrides: overrides,
  };
}

function withoutMirrorOf(state: PrinterState, printer: SavedPrinter | undefined): PrinterState {
  if (!printer) return state;
  return {
    ...state,
    calibrationOverrides: withoutKey(state.calibrationOverrides, printer.profileId),
  };
}

function mustFind(state: PrinterState, id: string): SavedPrinter {
  const found = state.savedPrinters.find((p) => p.id === id);
  if (!found) throw new Error(`Unknown saved printer: ${id}`);
  return found;
}

export interface NewSavedPrinter {
  readonly id: string;
  readonly profileId: PrinterProfileId;
  readonly nickname: string;
  readonly createdAt: string;
}

/**
 * Saves a printer. The first printer becomes active. A calibration already stored for the profile
 * (Swift-era override, no saved printer owns it yet) moves onto the new printer instead of being lost.
 */
export function addSavedPrinter(state: PrinterState, input: NewSavedPrinter): PrinterState {
  if (state.savedPrinters.some((p) => p.id === input.id)) {
    throw new Error(`Saved printer already exists: ${input.id}`);
  }
  const owned = state.savedPrinters.some((p) => p.profileId === input.profileId);
  const legacy = owned ? undefined : state.calibrationOverrides[input.profileId];
  const printer: SavedPrinter = {
    id: input.id,
    profileId: input.profileId,
    nickname: input.nickname.trim(),
    createdAt: input.createdAt,
    ...(legacy ? { calibration: legacy } : {}),
  };
  const next = { ...state, savedPrinters: [...state.savedPrinters, printer] };
  return activePrinter(next) ? next : mirrorActive({ ...next, activePrinterId: printer.id });
}

export function activateSavedPrinter(state: PrinterState, id: string): PrinterState {
  mustFind(state, id);
  const previous = activePrinter(state);
  return mirrorActive({ ...withoutMirrorOf(state, previous), activePrinterId: id });
}

export function renameSavedPrinter(
  state: PrinterState,
  id: string,
  nickname: string,
): PrinterState {
  mustFind(state, id);
  return mirrorActive({
    ...state,
    savedPrinters: state.savedPrinters.map((p) =>
      p.id === id ? { ...p, nickname: nickname.trim() } : p,
    ),
  });
}

/** Deleting the active printer activates the first remaining one, or falls back to the default profile. */
export function deleteSavedPrinter(state: PrinterState, id: string): PrinterState {
  const target = mustFind(state, id);
  const rest = state.savedPrinters.filter((p) => p.id !== id);
  if (state.activePrinterId !== id) return { ...state, savedPrinters: rest };
  const first = rest[0];
  const cleared = { ...withoutMirrorOf(state, target), savedPrinters: rest };
  return mirrorActive(
    first ? { ...cleared, activePrinterId: first.id } : { ...cleared, activePrinterId: undefined },
  );
}

/** Stores (or with `undefined` clears) one printer's measured calibration. Out-of-range input throws. */
export function setPrinterCalibration(
  state: PrinterState,
  id: string,
  calibration: CalibrationOverride | undefined,
): PrinterState {
  mustFind(state, id);
  if (calibration) {
    const { xMM, yMM, scaleX, scaleY } = calibration;
    const offsetsOk = [xMM, yMM].every((v) => Number.isFinite(v) && Math.abs(v) <= OFFSET_LIMIT_MM);
    const scalesOk = [scaleX, scaleY].every((v) => v >= SCALE_MIN && v <= SCALE_MAX);
    if (!offsetsOk || !scalesOk) throw new Error('Calibration outside the protected window');
  }
  return mirrorActive({
    ...state,
    savedPrinters: state.savedPrinters.map((p) => {
      if (p.id !== id) return p;
      const { calibration: _old, ...bare } = p;
      return calibration ? { ...bare, calibration } : bare;
    }),
  });
}

/** Whether this printer needs the fronts file / backs file flow: the user's word, else the profile's. */
export function printerManualDuplex(printer: SavedPrinter): boolean {
  if (printer.manualDuplex !== undefined) return printer.manualDuplex;
  return isPrinterProfileId(printer.profileId)
    ? PRINTER_PROFILES[printer.profileId].manualDuplex
    : false;
}

/** The active printer's duplex mode; false when no printer is saved. */
/** The user's strip pick for this paper; undefined = none. */
export function printerTone(
  printer: SavedPrinter,
  paper: PaperSizeOption,
): ToneAdjustment | undefined {
  return printer.toneByPaper?.[paper];
}

/** The measured colour profile of the printer's model, if it has one. */
export function printerColorLut(printer: SavedPrinter): ColorLut | undefined {
  return isPrinterProfileId(printer.profileId)
    ? PRINTER_PROFILES[printer.profileId].colorLut
    : undefined;
}

/** Everything a print does to raster colour on this printer and paper; undefined = nothing. */
export function printerColor(
  printer: SavedPrinter,
  paper: PaperSizeOption,
): PrintColor | undefined {
  const tone = printerTone(printer, paper);
  const lut = printerColorLut(printer);
  return tone || lut ? { ...(tone ? { tone } : {}), ...(lut ? { lut } : {}) } : undefined;
}

export function activeManualDuplex(state: PrinterState): boolean {
  const active = activePrinter(state);
  return active ? printerManualDuplex(active) : false;
}

export function setPrinterManualDuplex(
  state: PrinterState,
  id: string,
  manualDuplex: boolean,
): PrinterState {
  mustFind(state, id);
  return {
    ...state,
    savedPrinters: state.savedPrinters.map((p) => (p.id === id ? { ...p, manualDuplex } : p)),
  };
}

export function setPrinterMargins(
  state: PrinterState,
  id: string,
  margins: PrintableMargins | undefined,
): PrinterState {
  mustFind(state, id);
  const valid = margins && PrintableMarginsSchema.parse(margins);
  return {
    ...state,
    savedPrinters: state.savedPrinters.map((p) => {
      if (p.id !== id) return p;
      const { printableMarginsMM: _old, ...rest } = p;
      return valid ? { ...rest, printableMarginsMM: valid } : rest;
    }),
  };
}

export function recordPrinterVerification(
  state: PrinterState,
  id: string,
  record: VerificationRecord,
): PrinterState {
  mustFind(state, id);
  return {
    ...state,
    savedPrinters: state.savedPrinters.map((p) =>
      p.id === id
        ? {
            ...p,
            verificationHistory: [...(p.verificationHistory ?? []), record].slice(
              -VERIFICATION_HISTORY_LIMIT,
            ),
          }
        : p,
    ),
  };
}

export interface ActivePrinterSelection {
  readonly profileId: PrinterProfileId;
  readonly nickname?: string;
  readonly measured?: MeasuredCalibration;
}

/**
 * What the editor feeds to `applyPrinterProfile(settings, profileId, { nickname, measured })`:
 * Swift's PrinterProfileStore.selectedProfile + nickname + PrinterCalibrationOverrideStore.override.
 */
export function activePrinterSelection(state: PrinterState): ActivePrinterSelection {
  const raw = state.selectedProfileId ?? '';
  const profileId = isPrinterProfileId(raw) ? raw : DEFAULT_PRINTER_PROFILE_ID;
  const saved = state.calibrationOverrides[profileId];
  const nickname = state.nickname?.trim();
  return {
    profileId,
    ...(nickname ? { nickname } : {}),
    ...(saved
      ? {
          measured: {
            x: saved.xMM,
            y: saved.yMM,
            scaleX: clampScale(saved.scaleX),
            scaleY: clampScale(saved.scaleY),
          },
        }
      : {}),
  };
}

export function setPrinterTone(
  state: PrinterState,
  id: string,
  paper: PaperSizeOption,
  tone: ToneAdjustment | undefined,
): PrinterState {
  mustFind(state, id);
  const valid = tone && ToneAdjustmentSchema.parse(tone);
  return {
    ...state,
    savedPrinters: state.savedPrinters.map((p) => {
      if (p.id !== id) return p;
      const { toneByPaper: old, ...rest } = p;
      const { [paper]: _drop, ...others } = old ?? {};
      const next = valid ? { ...others, [paper]: valid } : others;
      return Object.keys(next).length > 0 ? { ...rest, toneByPaper: next } : rest;
    }),
  };
}
