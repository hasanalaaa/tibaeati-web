import { PDFArray, PDFDict, PDFDocument, PDFName } from 'pdf-lib';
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
    // QA-S3: count pages with a bounded walk first; pdf-lib's own count expands the whole tree.
    if (boundedPageCount(doc, MAX_IMPORTED_PDF_PAGES) > MAX_IMPORTED_PDF_PAGES) throw invalid();
    const count = doc.getPageCount();
    if (count < 1 || count > MAX_IMPORTED_PDF_PAGES) throw invalid();
    for (const page of doc.getPages()) {
      for (const { x, y, width, height } of [page.getMediaBox(), page.getCropBox()]) {
        if (
          !Number.isFinite(x) ||
          !Number.isFinite(y) ||
          ![width, height].every((v) => Number.isFinite(v) && v > 0 && v <= MAX_PAGE_POINTS)
        )
          throw invalid();
      }
    }
    return count;
  } catch {
    throw invalid();
  }
}

/** Page-tree nodes visited at most while counting. */
const MAX_TREE_NODES = 10_000;

/**
 * QA-S3: the page count, or `limit + 1` as soon as it passes `limit`, the tree shares a node
 * (a 2 KB file whose Kids repeat one node 10 times per level expands to 10^8 pages inside
 * pdf-lib's own count) or it holds too many nodes. A real PDF's page tree is a plain tree.
 */
export function boundedPageCount(doc: PDFDocument, limit: number): number {
  const over = limit + 1;
  const root = doc.catalog.lookupMaybe(PDFName.of('Pages'), PDFDict);
  if (!root) return 0;
  const seen = new Set<PDFDict>();
  const stack: PDFDict[] = [root];
  let pages = 0;
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) break;
    if (seen.has(node) || seen.size >= MAX_TREE_NODES) return over;
    seen.add(node);
    const kids = node.lookupMaybe(PDFName.of('Kids'), PDFArray);
    if (!kids) {
      if ((pages += 1) > limit) return over;
      continue;
    }
    for (let i = 0; i < kids.size(); i += 1) {
      const kid = kids.lookup(i);
      if (kid instanceof PDFDict) stack.push(kid);
    }
  }
  return pages;
}
