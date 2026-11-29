/** Preview resolution cap (DocumentPrintService preview: 120 dpi, at most 4 MP). */
const PREVIEW_DPI = 120;
const PREVIEW_MAX_PIXELS = 4_000_000;

export interface RenderedPdfPage {
  readonly png: Blob;
  readonly pageCount: number;
}

/**
 * Opens a PDF with pdf.js, loaded on first use only; its worker file is served from this origin
 * (no CDN). The caller must `destroy()` the task when done.
 */
export async function openPdf(pdf: Blob) {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({
    data: new Uint8Array(await pdf.arrayBuffer()),
    useSystemFonts: true,
  });
  return { doc: await task.promise, destroy: () => task.destroy() };
}

/** Rasterises one page of a PDF (on-screen preview by default; scans ask for more). */
export async function renderPdfPage(
  pdf: Blob,
  pageIndex: number,
  { dpi = PREVIEW_DPI, maxPixels = PREVIEW_MAX_PIXELS } = {},
): Promise<RenderedPdfPage> {
  const { doc, destroy } = await openPdf(pdf);
  try {
    const page = await doc.getPage(Math.min(Math.max(1, pageIndex + 1), doc.numPages));
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(dpi / 72, Math.sqrt(maxPixels / Math.max(1, base.width * base.height)));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    await page.render({ canvas, viewport }).promise;
    const png = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => {
        if (b) resolve(b);
        else reject(new Error('PDF preview encoding failed'));
      }, 'image/png');
    });
    canvas.width = 0;
    canvas.height = 0;
    return { png, pageCount: doc.numPages };
  } finally {
    await destroy();
  }
}
