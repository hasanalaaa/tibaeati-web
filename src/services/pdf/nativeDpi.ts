import { PDFDict, PDFDocument, PDFName, PDFNumber, PDFStream } from 'pdf-lib';

/**
 * Resolution of the scan inside each page: the largest image's pixels over the page size.
 * 0 for a page with no image (vector or text only). Rendering a page at its native dpi keeps
 * every scanned pixel; rendering below it throws detail away.
 */
export async function pdfNativeDpi(pdf: Blob): Promise<number[]> {
  const doc = await PDFDocument.load(await pdf.arrayBuffer(), { updateMetadata: false });
  const IMAGE = PDFName.of('Image');
  return doc.getPages().map((page) => {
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
