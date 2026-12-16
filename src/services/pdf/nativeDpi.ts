import { PDFDict, PDFDocument, PDFName, PDFNumber, PDFStream } from 'pdf-lib';
import { placedImages, scanDpiOf } from './placedImages';

/**
 * Resolution of the scan inside each page: the image covering the most of the page, its pixels
 * over the length it is drawn at (`placedImages`, C1). 0 for a page with no image (vector or text
 * only). Rendering a page at its native dpi keeps every scanned pixel; rendering below it throws
 * detail away. A content stream the reader cannot follow falls back to the old estimate: the
 * largest image's pixels over the page's longest side.
 */
export async function pdfNativeDpi(pdf: Blob): Promise<number[]> {
  const doc = await PDFDocument.load(await pdf.arrayBuffer(), { updateMetadata: false });
  const IMAGE = PDFName.of('Image');
  return doc.getPages().map((page) => {
    try {
      const placed = placedImages(doc.context, page.node);
      // No image found drawn (an annotation, a pattern, an odd Contents): the old estimate.
      if (placed.length > 0) return Math.round(scanDpiOf(placed));
    } catch {
      // Fall through to the page-size estimate.
    }
    const { width, height } = page.getSize();
    const longestInch = Math.max(width, height) / 72;
    const xobjects = page.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    let best = 0;
    for (const [name] of xobjects?.entries() ?? []) {
      // lookupMaybe(…, PDFStream) throws on a malformed entry (a dict, say); pdf.js may still draw
      // the page, so such an entry is skipped rather than failing the whole file.
      const stream = xobjects?.lookup(name);
      if (!(stream instanceof PDFStream) || stream.dict.get(PDFName.of('Subtype')) !== IMAGE)
        continue;
      const w = stream.dict.lookupMaybe(PDFName.of('Width'), PDFNumber)?.asNumber() ?? 0;
      const h = stream.dict.lookupMaybe(PDFName.of('Height'), PDFNumber)?.asNumber() ?? 0;
      best = Math.max(best, Math.max(w, h) / longestInch);
    }
    return Math.round(best);
  });
}
