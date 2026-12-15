import { MAXIMUM_CARDS_PER_PROJECT } from '../constants';
import type { NewId } from '../ids';
import { createCardEntry } from '../models/cardEntry';
import { createPrintProject } from '../models/printProject';
import type { PrintProject } from '../models/printProject';
import { applyMarginPreset, defaultProjectSettings } from '../models/projectSettings';
import type { ProjectSettings } from '../models/projectSettings';
import type { CardKind } from '../templates';
import type { Table } from './csvParser';
import { BatchFieldError, isQRTemplate, qrPayload, renderText, validate } from './fields';
import { exactSizePoints, LOCKED_TEMPLATES } from '../templates';
import { encodePlan, qrFitsCard } from './overlayPlan';

export type BatchImportFailure =
  | { readonly kind: 'tooManyRows'; readonly count: number; readonly max: number }
  | { readonly kind: 'emptyFile' }
  | { readonly kind: 'notCSV'; readonly name: string };

export class BatchImportError extends Error {
  readonly failure: BatchImportFailure;
  constructor(failure: BatchImportFailure) {
    super(failure.kind);
    this.name = 'BatchImportError';
    this.failure = failure;
  }
}

/** BatchGenerationService.validateRowCapacity. */
export function validateRowCapacity(rows: number): void {
  if (rows > MAXIMUM_CARDS_PER_PROJECT) {
    throw new BatchImportError({
      kind: 'tooManyRows',
      count: rows,
      max: MAXIMUM_CARDS_PER_PROJECT,
    });
  }
  if (rows === 0) throw new BatchImportError({ kind: 'emptyFile' });
}

/** Only `.csv` and `.txt` are read; Excel workbooks get a "Save As CSV UTF-8" message. */
export function validateCsvFileName(name: string): void {
  if (!/\.(csv|txt)$/i.test(name)) throw new BatchImportError({ kind: 'notCSV', name });
}

export interface BatchTemplates {
  /** `undefined` when the field is empty (a single space IS a template, like Swift). */
  readonly front?: string;
  readonly back?: string;
  readonly qr?: string;
}

/**
 * BatchGenerationService.makeProject: one card per row with shared artwork; text and QR travel
 * on the card as plan keys and are drawn at export. The QR is always on the back.
 */
export function makeBatchProject(input: {
  readonly name: string;
  readonly kind: CardKind;
  readonly frontArt: string;
  readonly backArt?: string;
  readonly table: Table;
  readonly templates: BatchTemplates;
  readonly settings?: ProjectSettings;
  readonly now: Date;
  readonly newId: NewId;
}): PrintProject {
  const { table, templates } = input;
  validateRowCapacity(table.rows.length);
  const columns = new Set(table.columns);
  if (templates.front !== undefined) validate(templates.front, columns);
  if (templates.back !== undefined) validate(templates.back, columns);
  if (templates.qr !== undefined) {
    validate(templates.qr, columns);
    if (!isQRTemplate(templates.qr)) {
      throw new BatchFieldError({ kind: 'invalidTemplate', reason: 'QR template must be {qr:…}' });
    }
  }
  const settings = input.settings ?? applyMarginPreset(defaultProjectSettings(), 'balanced');
  const cardSize = exactSizePoints(LOCKED_TEMPLATES[input.kind]);
  const cards = table.rows.map((row, i) => {
    const seq = i + 1;
    const front =
      templates.front === undefined ? null : renderText(templates.front, row, seq, columns);
    const back =
      templates.back === undefined ? null : renderText(templates.back, row, seq, columns);
    const qr = templates.qr === undefined ? null : qrPayload(templates.qr, row, seq);
    // QA-E1: a QR too long to draw used to print as nothing, with no warning.
    if (qr !== null && qr !== '' && !qrFitsCard(qr, cardSize, settings.safeAreaMM)) {
      throw new BatchFieldError({ kind: 'qrTooLong', row: seq });
    }
    return {
      ...createCardEntry(
        {
          kind: input.kind,
          order: i,
          frontImageFileName: input.frontArt,
          backImageFileName: input.backArt ?? input.frontArt,
        },
        input.newId,
      ),
      batchFrontPlanKey: encodePlan(front, null),
      batchBackPlanKey: encodePlan(back, qr),
    };
  });
  return createPrintProject(
    {
      name: input.name === '' ? 'Batch' : input.name,
      mode: input.kind === 'unified' ? 'unifiedOnly' : 'housingOnly',
      settings,
      cards,
    },
    input.now,
    input.newId,
  );
}
