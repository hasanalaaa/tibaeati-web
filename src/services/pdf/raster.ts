import { DomainError } from '@/domain/errors';
/** Preview resolution cap (DocumentPrintService preview: 120 dpi, at most 4 MP). */
const PREVIEW_DPI = 120;
const PREVIEW_MAX_PIXELS = 4_000_000;

/** SEC-2: no single pdf.js step on a user file may run longer than this. */
export const PDF_STEP_TIMEOUT_MS = 30_000;
/** SEC-2: an embedded image larger than this (total pixels) is skipped, not decoded. */
export const MAX_PDF_IMAGE_PIXELS = 50_000_000;

const pdfRefused = () =>
  new DomainError({ code: 'invalidProject', reason: { key: 'docs.error.invalidPdf' } });

/**
 * Settles with `work`, or cancels it and rejects when the time is up (refused PDF) or `signal`
 * aborts: a hostile or broken file cannot hang the app.
 */
export function bounded<T>(
  work: Promise<T>,
  cancel: () => unknown,
  signal?: AbortSignal,
  ms = PDF_STEP_TIMEOUT_MS,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const stop = (reason: unknown) => {
      finish();
      void Promise.resolve()
        .then(cancel)
        .catch(() => undefined);
      reject(reason instanceof Error ? reason : new DOMException('Aborted', 'AbortError'));
    };
    const onAbort = () => {
      stop(signal?.reason);
    };
    const timer = setTimeout(() => {
      stop(pdfRefused());
    }, ms);
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    work.then(
      (value) => {
        finish();
        resolve(value);
      },
      (error: unknown) => {
        finish();
        reject(error instanceof Error ? error : pdfRefused());
      },
    );
  });
}

export interface RenderedPdfPage {
  readonly png: Blob;
  readonly pageCount: number;
}

/**
 * Opens a PDF with pdf.js, loaded on first use only; its worker file is served from this origin
 * (no CDN). The caller must `destroy()` the task when done.
 */
export async function openPdf(pdf: Blob, signal?: AbortSignal) {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({
    data: new Uint8Array(await pdf.arrayBuffer()),
    useSystemFonts: true,
    // SEC-2: no decompression bombs. (pdf.js 6 has no eval font path; the CSP forbids eval too.)
    maxImageSize: MAX_PDF_IMAGE_PIXELS,
  });
  const destroy = () => task.destroy();
  return { doc: await bounded(task.promise, destroy, signal), destroy };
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
    const render = page.render({ canvas, viewport });
    await bounded(render.promise, () => {
      render.cancel();
    });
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
