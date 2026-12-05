import { PDFDocument } from 'pdf-lib';
import { DomainError } from '@/domain/errors';

/** DocumentFileStore.importPDF limits. */
export const MAX_IMPORTED_PDF_BYTES = 50 * 1024 * 1024;
export const MAX_IMPORTED_PDF_PAGES = 100;
const MAX_PAGE_POINTS = 10_000;

/**
 * Validates a user PDF before it is stored: size, parseable, not encrypted (pdf-lib refuses
 * encrypted files, which covers locked and print-restricted PDFs: PLAN D15), 1...100 pages,
 * every media box finite and at most 10 000 pt. Returns the page count.
 */
export async function validatePdf(file: Blob): Promise<number> {
  const invalid = () =>
    new DomainError({ code: 'invalidProject', reason: { key: 'docs.error.invalidPdf' } });
  if (file.size === 0 || file.size > MAX_IMPORTED_PDF_BYTES) throw invalid();
  const bytes = await file.arrayBuffer();
  // SEC-2 fuzzing: a damaged file can also break page lookup after a successful load, so the
  // whole inspection is one refusal boundary.
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const count = doc.getPageCount();
    if (count < 1 || count > MAX_IMPORTED_PDF_PAGES) throw invalid();
    for (const page of doc.getPages()) {
      const { width, height } = page.getMediaBox();
      const ok = [width, height].every((v) => Number.isFinite(v) && v > 0 && v <= MAX_PAGE_POINTS);
      if (!ok) throw invalid();
    }
    return count;
  } catch {
    throw invalid();
  }
}
