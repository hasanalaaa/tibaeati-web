import { createCardEntry } from '@/domain/models/cardEntry';
import type { CardEntry } from '@/domain/models/cardEntry';
import { createDocumentJob } from '@/domain/models/documentJob';
import { DEFAULT_PLACEMENT } from '@/domain/models/cardImagePlacement';
import { createPrintProject } from '@/domain/models/printProject';
import type { PrintProject } from '@/domain/models/printProject';
import type { PrinterState } from '@/domain/models/printerState';
import {
  DEFAULT_PRINTER_PROFILE_ID,
  applyPrinterProfile,
  isPrinterProfileId,
} from '@/domain/printers/profiles';
import type { PrinterProfileId } from '@/domain/printers/profiles';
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

/**
 * applySelectedPrinterProfile + OutputOptimizationService.apply: stamps the selected printer's
 * calibration (and a measured override, if any) onto the settings, then tunes DPI and margins.
 * Without `force` the profile is only re-applied when it or the nickname changed.
 */
export function applyStoredPrinter(
  project: PrintProject,
  printers: PrinterState,
  force = false,
): PrintProject {
  const id = selectedProfileId(printers);
  const nickname = (printers.nickname ?? '').trim();
  const { settings } = project;
  const upToDate =
    settings.appliedPrinterProfileID === id && (settings.printerNickname ?? '') === nickname;
  let next = project;
  if (force || !upToDate) {
    const override = printers.calibrationOverrides[id];
    next = {
      ...project,
      settings: applyPrinterProfile(settings, id, {
        ...(nickname === '' ? {} : { nickname }),
        ...(override
          ? {
              measured: {
                x: override.xMM,
                y: override.yMM,
                scaleX: override.scaleX,
                scaleY: override.scaleY,
              },
            }
          : {}),
      }),
    };
  }
  return normalized(optimizeOutput(next, id));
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
