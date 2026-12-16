import type { PDFDocument } from 'pdf-lib';
import { calibrationSheet } from '@/domain/calibration/sheet';
import { FIXED_PDF_IMAGE_DPI } from '@/domain/constants';
import { documentPageOps, documentPlan, type SourcePdfPage } from '@/domain/documents/layout';
import { DomainError } from '@/domain/errors';
import { isLayoutEmpty, type GeneratedLayout } from '@/domain/layout/types';
import { documentPdfFileNames, type DocumentJob } from '@/domain/models/documentJob';
import type { PersonalPhoto } from '@/domain/models/personalPhoto';
import type { PrintProject } from '@/domain/models/printProject';
import {
  clampedExportDPI,
  normalizeSettings,
  paperPageSizePoints,
  type PaperSizeOption,
  type ProjectSettings,
} from '@/domain/models/projectSettings';
import { personalPhotoSheetOps } from '@/domain/photos/layout';
import { a4PageSizePoints } from '@/domain/units';
import type { ColorLut } from '@/domain/printers/printColor';
import { toneSampleOps, toneStripSheet } from '@/domain/printers/tone';
import { renderRaster } from '../image/render';
import { cardPageOps } from './pagePlan';

/** Enough for a smooth swatch; the colours, not fine detail, are what the user compares. */
const TONE_SWATCH_DPI = 300;

/** EXP-2: a shared or printed file must not carry the project's (often personal) name. */
const GENERIC_PDF_TITLE = 'Tibaeati';
import { createPdf, loadSourcePdf, PdfWriter, savePdf, type ExportDeps } from './writer';

/**
 * OUT-DUPLEX: which pages to write. `both` interleaves front and back of every sheet (automatic
 * duplex). A printer without duplex prints `fronts`, then the turned stack gets `backs`, or
 * `backsReversed` when its tray stacks pages face up (the last sheet ends on top).
 */
export type SheetSides = 'both' | 'fronts' | 'backs' | 'backsReversed';

/**
 * Card project: page size is exactly the paper size; each physical sheet's front is followed by its
 * matching back (PDFExportService.exportPDF). Back rectangles come from the layout engine, so the
 * backs of a manual-duplex export are exactly the pages automatic duplex would print.
 */
export async function exportProjectPdf(
  project: PrintProject,
  layout: GeneratedLayout,
  deps: ExportDeps,
  sides: SheetSides = 'both',
): Promise<Blob> {
  if (isLayoutEmpty(layout)) throw new DomainError({ code: 'noPrintableCards' });
  const settings = normalizeSettings(project.settings);
  const doc = await createPdf({
    title: GENERIC_PDF_TITLE,
    ...(project.mode === 'mixed'
      ? { subject: 'Unified cards followed continuously by Housing cards, paired duplex sheets' }
      : {}),
  });
  const writer = new PdfWriter(doc, deps, { dpi: clampedExportDPI(settings) });
  // A sheet without backs still gets an empty back page, so the pairing never shifts.
  const sheets = layout.frontPages.map((front, index) => ({
    front,
    back: layout.backPages[index] ?? [],
  }));
  const pages =
    sides === 'both'
      ? sheets.flatMap((s) => [s.front, s.back])
      : sides === 'fronts'
        ? sheets.map((s) => s.front)
        : sides === 'backs'
          ? sheets.map((s) => s.back)
          : sheets.map((s) => s.back).reverse();
  for (const [index, slots] of pages.entries()) {
    await writer.addPage(layout.pageSize, cardPageOps(slots, project, layout.pageSize));
    deps.onProgress?.(index + 1, pages.length);
  }
  // QA-P3: saving a large file takes seconds; a Cancel pressed during the last page still counts.
  deps.signal?.throwIfAborted();
  return savePdf(doc);
}

export interface CalibrationDeps {
  /** Translates the sheet's i18n keys (see CALIBRATION_SHEET_KEYS and `duplexEdge.*`). */
  translate(key: string): string;
  signal?: AbortSignal;
}

/** CalibrationSheetService.makeTestSheet: two pages, nothing raster except non-Latin labels. */
export async function exportCalibrationSheetPdf(
  settings: ProjectSettings,
  printerName: string,
  deps: CalibrationDeps,
): Promise<Blob> {
  const sheet = calibrationSheet(settings, printerName);
  const doc = await createPdf({ title: sheet.title });
  const writerDeps: ExportDeps = {
    loadBlob: () => Promise.resolve(undefined),
    ...(deps.signal ? { signal: deps.signal } : {}),
  };
  const writer = new PdfWriter(doc, writerDeps, {
    dpi: FIXED_PDF_IMAGE_DPI,
    translate: (key) => deps.translate(key),
  });
  for (const ops of sheet.pages) await writer.addPage(sheet.pageSize, ops);
  return savePdf(doc);
}

/** COLOR: the print-and-pick tone strip; each swatch is rendered with its own tone curve. */
export async function exportToneStripPdf(
  paper: PaperSizeOption,
  deps: CalibrationDeps,
  /** The printer's measured profile: the strip then shows each tone as this printer will print it. */
  lut?: ColorLut,
): Promise<Blob> {
  const sheet = toneStripSheet(paperPageSizePoints(paper));
  const swatches = new Map<string, Blob>();
  for (const swatch of sheet.swatches) {
    deps.signal?.throwIfAborted();
    const raster = await renderRaster(
      {
        widthPt: swatch.size.width,
        heightPt: swatch.size.height,
        dpi: TONE_SWATCH_DPI,
        ops: toneSampleOps(swatch.size),
        sources: {},
        format: 'image/png',
        color: { tone: swatch.tone, ...(lut ? { lut } : {}) },
      },
      deps.signal ? { signal: deps.signal } : {},
    );
    swatches.set(swatch.source, raster.blob);
  }
  const doc = await createPdf({ title: 'Tibaeati tone strip' });
  const writer = new PdfWriter(
    doc,
    {
      loadBlob: (name) => Promise.resolve(swatches.get(name)),
      ...(deps.signal ? { signal: deps.signal } : {}),
    },
    { dpi: TONE_SWATCH_DPI, translate: (key) => deps.translate(key) },
  );
  await writer.addPage(sheet.pageSize, sheet.ops);
  return savePdf(doc);
}

/** PersonalPhotoService.exportPDF: one A4 page, ten 30 x 40 mm photos; the photo is embedded once. */
export async function exportPersonalPhotosPdf(
  photo: PersonalPhoto,
  deps: ExportDeps,
): Promise<Blob> {
  if (photo.imageFileName === undefined) throw new DomainError({ code: 'noPrintableCards' });
  const doc = await createPdf({
    title: GENERIC_PDF_TITLE,
    subject: '10 personal photos, 30 x 40 mm, A4, print at 100%',
  });
  const writer = new PdfWriter(doc, deps, { dpi: FIXED_PDF_IMAGE_DPI });
  await writer.addPage(
    a4PageSizePoints(),
    personalPhotoSheetOps(photo.imageFileName, photo.placement),
  );
  deps.onProgress?.(1, 1);
  return savePdf(doc);
}

/**
 * DocumentPrintService.exportPDF: actual-size copies on `paper`, or, in original-size mode, every
 * source PDF page at its own size. PDF pages are copied as vectors (form XObjects), images are
 * rendered at up to 600 dpi; mixed jobs combine both.
 */
export async function exportDocumentPdf(
  job: DocumentJob,
  paper: PaperSizeOption,
  deps: ExportDeps,
): Promise<Blob> {
  return (await buildDocumentPdf(job, paper, deps)).pdf;
}

/**
 * DOCS-2: only page `index` (clamped) of the document export, for the preview, so an edit does
 * not re-embed every page. `pageCount` and `index` describe the whole export.
 */
export function exportDocumentPage(
  job: DocumentJob,
  paper: PaperSizeOption,
  index: number,
  deps: ExportDeps,
): Promise<{ pdf: Blob; pageCount: number; index: number }> {
  return buildDocumentPdf(job, paper, deps, index);
}

async function buildDocumentPdf(
  job: DocumentJob,
  paper: PaperSizeOption,
  deps: ExportDeps,
  only?: number,
): Promise<{ pdf: Blob; pageCount: number; index: number }> {
  const sources = new Map<string, PDFDocument>();
  for (const fileName of new Set(documentPdfFileNames(job))) {
    deps.signal?.throwIfAborted();
    sources.set(fileName, await loadSourcePdf(deps, fileName));
  }
  const sourcePage = (fileName: string, pageNumber: number): SourcePdfPage | undefined => {
    const page = sources.get(fileName)?.getPages()[pageNumber - 1];
    if (!page) return undefined;
    const crop = page.getCropBox();
    return {
      cropBox: { width: crop.width, height: crop.height },
      rotation: page.getRotation().angle,
    };
  };
  const plan = documentPlan(job, paper, sourcePage);
  if (plan.pages.length === 0) throw new DomainError({ code: 'noPrintableCards' });

  const doc = await createPdf({
    title: GENERIC_PDF_TITLE,
    subject: 'Actual-size document copies. Print at 100%.',
  });
  const writer = new PdfWriter(doc, deps, { dpi: FIXED_PDF_IMAGE_DPI }, sources);
  const pick = only === undefined ? undefined : Math.min(Math.max(0, only), plan.pages.length - 1);
  for (const [index, slots] of plan.pages.entries()) {
    const size = plan.sizes[index];
    if (!size || (pick !== undefined && index !== pick)) continue;
    await writer.addPage(size, documentPageOps(job, slots, size));
    deps.onProgress?.(index + 1, plan.pages.length);
  }
  return { pdf: await savePdf(doc), pageCount: plan.pages.length, index: pick ?? 0 };
}
