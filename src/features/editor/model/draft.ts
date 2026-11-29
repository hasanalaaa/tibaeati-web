import { createCardEntry } from '@/domain/models/cardEntry';
import type { CardEntry } from '@/domain/models/cardEntry';
import { createDocumentJob } from '@/domain/models/documentJob';
import { DEFAULT_PLACEMENT } from '@/domain/models/cardImagePlacement';
import { createPrintProject } from '@/domain/models/printProject';
import type { PrintProject } from '@/domain/models/printProject';
import type { ProjectSettings } from '@/domain/models/projectSettings';
import { activePrinterSelection } from '@/domain/models/printerState';
import type { ActivePrinterSelection, PrinterState } from '@/domain/models/printerState';
import {
  DEFAULT_PRINTER_PROFILE_ID,
  applyPrinterProfile,
  isPrinterProfileId,
  printerCalibrationValues,
} from '@/domain/printers/profiles';
import type { MeasuredCalibration, PrinterProfileId } from '@/domain/printers/profiles';
import { optimizeOutput } from '@/domain/printers/outputOptimization';
import type { ProjectMode } from '@/domain/modes';
import { modeCardKinds } from '@/domain/modes';
import { LOCKED_TEMPLATES } from '@/domain/templates';
import type { NewId } from '@/domain/ids';
import { normalized } from './normalize';

/** The card modes this editor handles. */
export const EDITOR_MODES = [
  'unifiedOnly',
  'housingOnly',
  'mixed',
] as const satisfies readonly ProjectMode[];
export type EditorMode = (typeof EDITOR_MODES)[number];

export const isEditorMode = (mode: string): mode is EditorMode =>
  (EDITOR_MODES as readonly string[]).includes(mode);

/** ProjectEditorViewModel.defaultCards: every locked template pre-created, unified first. */
export function defaultCards(mode: ProjectMode, newId: NewId): CardEntry[] {
  return modeCardKinds(mode).flatMap((kind) =>
    Array.from({ length: LOCKED_TEMPLATES[kind].defaultCardCount }, (_, order) =>
      createCardEntry({ kind, order }, newId),
    ),
  );
}

export function selectedProfileId(printers: PrinterState): PrinterProfileId {
  const id = printers.selectedProfileId;
  return id !== undefined && isPrinterProfileId(id) ? id : DEFAULT_PRINTER_PROFILE_ID;
}

const sameCalibration = (a: MeasuredCalibration, b: MeasuredCalibration): boolean =>
  Math.abs(a.x - b.x) < 1e-6 &&
  Math.abs(a.y - b.y) < 1e-6 &&
  Math.abs(a.scaleX - b.scaleX) < 1e-6 &&
  Math.abs(a.scaleY - b.scaleY) < 1e-6;

interface CalibrationDrift {
  readonly selection: ActivePrinterSelection;
  /** The project's applied profile or nickname is not the selected printer's. */
  readonly printerChanged: boolean;
  /** The printer's calibration changed since it was applied to this project. */
  readonly stale: boolean;
  /** The project's duplex values no longer match what the printer wrote. */
  readonly editedByHand: boolean;
}

function calibrationDrift(settings: ProjectSettings, printers: PrinterState): CalibrationDrift {
  const selection = activePrinterSelection(printers);
  const { profileId } = selection;
  const printerChanged =
    settings.appliedPrinterProfileID !== profileId ||
    (settings.printerNickname ?? '') !== (selection.nickname ?? '');
  // Projects saved before the stamp existed were written with the profile's built-in values.
  const stamp = settings.appliedCalibration ?? printerCalibrationValues(profileId);
  const current = {
    x: settings.backOffsetXMM,
    y: settings.backOffsetYMM,
    scaleX: settings.backScaleX,
    scaleY: settings.backScaleY,
  };
  const wanted = printerCalibrationValues(profileId, selection.measured);
  return {
    selection,
    printerChanged,
    stale: !sameCalibration(stamp, wanted) && !sameCalibration(current, wanted),
    editedByHand: !sameCalibration(current, stamp),
  };
}

/**
 * applySelectedPrinterProfile + OutputOptimizationService.apply: stamps the selected printer's
 * calibration (and a measured override, if any) onto the settings, then tunes DPI and margins.
 * Without `force` the profile is re-applied when the printer changed, or when its calibration
 * changed and the project still holds the values the printer wrote (hand edits are kept).
 */
export function applyStoredPrinter(
  project: PrintProject,
  printers: PrinterState,
  force = false,
): PrintProject {
  const drift = calibrationDrift(project.settings, printers);
  const { profileId, nickname, measured } = drift.selection;
  const next =
    force || drift.printerChanged || (drift.stale && !drift.editedByHand)
      ? {
          ...project,
          settings: applyPrinterProfile(project.settings, profileId, {
            ...(nickname === undefined ? {} : { nickname }),
            ...(measured === undefined ? {} : { measured }),
          }),
        }
      : project;
  return normalized(optimizeOutput(next, profileId));
}

/** The printer's newer calibration, when this project's hand-edited values are keeping it out. */
export function pendingCalibration(
  project: PrintProject,
  printers: PrinterState,
): ActivePrinterSelection | undefined {
  const drift = calibrationDrift(project.settings, printers);
  return !drift.printerChanged && drift.stale && drift.editedByHand ? drift.selection : undefined;
}

/** A new, empty project for `mode`. Not stored until it has an image. */
export function createDraft(
  mode: ProjectMode,
  printers: PrinterState,
  now: Date,
  newId: NewId,
): PrintProject {
  // ProjectEditorViewModel.init(mode): each mode starts with its own empty content.
  const base = createPrintProject(
    {
      name: '',
      mode,
      cards: defaultCards(mode, newId),
      ...(mode === 'personalPhotos' ? { personalPhoto: { placement: DEFAULT_PLACEMENT } } : {}),
      ...(mode === 'passport' ? { documentJob: createDocumentJob('passportOpenPortrait') } : {}),
      ...(mode === 'documents' ? { documentJob: createDocumentJob('a4') } : {}),
    },
    now,
    newId,
  );
  return applyStoredPrinter(base, printers);
}
