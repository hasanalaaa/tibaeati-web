import { Zip, ZipPassThrough } from 'fflate';
import { downloadBlob } from '@/lib/download';
import {
  chooseSaveStrategy,
  choosePrintStrategy,
  detectCapabilities,
  type Capabilities,
} from './capabilities';
import { pagesZipFileName } from './fileNames';

export interface ExportFile {
  readonly blob: Blob;
  readonly fileName: string;
}

/**
 * `needsGesture`: the browser refused because the tap that started the export has expired
 * (share sheets and pop-ups need a fresh user gesture). The caller keeps the file and asks for
 * another tap.
 */
export type SaveOutcome = 'downloaded' | 'shared' | 'opened' | 'cancelled' | 'needsGesture';
export type ShareOutcome = 'shared' | 'cancelled' | 'unsupported' | 'needsGesture';
export type PrintOutcome = 'dialog' | 'shared' | 'opened' | 'cancelled' | 'needsGesture';

const OBJECT_URL_LIFETIME_MS = 60_000;
const IFRAME_LOAD_TIMEOUT_MS = 8_000;
const IFRAME_CLEANUP_MS = 5 * 60_000;

export const browserCapabilities = (): Capabilities => detectCapabilities(navigator);

const toFile = ({ blob, fileName }: ExportFile): File =>
  new File([blob], fileName, { type: blob.type });

function errorName(error: unknown): string {
  return error instanceof DOMException || error instanceof Error ? error.name : '';
}

/** Runs `navigator.share`; maps a dismissed or expired sheet to an outcome instead of an error. */
async function shareFiles(
  files: readonly File[],
  title: string,
): Promise<'shared' | 'cancelled' | 'needsGesture'> {
  try {
    await navigator.share({ files: [...files], title });
    return 'shared';
  } catch (error) {
    const name = errorName(error);
    if (name === 'AbortError') return 'cancelled';
    if (name === 'NotAllowedError') return 'needsGesture';
    throw error;
  }
}

function openBlob(blob: Blob): 'opened' | 'needsGesture' {
  const url = URL.createObjectURL(blob);
  const opened = window.open(url, '_blank');
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, OBJECT_URL_LIFETIME_MS);
  return opened === null ? 'needsGesture' : 'opened';
}

/** Saves one file the way this platform allows (see `chooseSaveStrategy`). */
export async function saveFile(
  blob: Blob,
  fileName: string,
  caps: Capabilities = browserCapabilities(),
): Promise<SaveOutcome> {
  const file = toFile({ blob, fileName });
  switch (chooseSaveStrategy(caps, [file])) {
    case 'download':
      downloadBlob(blob, fileName);
      return 'downloaded';
    case 'share':
      return shareFiles([file], fileName);
    case 'open':
      return openBlob(blob);
  }
}

/**
 * Several files: one share sheet on the iOS home-screen app, one zip elsewhere (browsers ask the
 * user before allowing a burst of separate downloads).
 */
export async function saveFiles(
  files: readonly ExportFile[],
  projectName: string,
  caps: Capabilities = browserCapabilities(),
): Promise<SaveOutcome> {
  const [only] = files;
  if (files.length === 1 && only) return saveFile(only.blob, only.fileName, caps);
  if (caps.iosStandalone && caps.canShareFiles(files.map(toFile))) {
    return shareFiles(files.map(toFile), projectName);
  }
  // Already-compressed pages: pass through bounded chunks, not a second full set of buffers.
  const parts: Blob[] = [];
  let failure: Error | undefined;
  const zip = new Zip((error, chunk) => {
    if (error) failure = error;
    else parts.push(new Blob([chunk]));
  });
  const step = 1024 * 1024;
  for (const { blob, fileName } of files) {
    const entry = new ZipPassThrough(fileName);
    zip.add(entry);
    for (let start = 0; start < blob.size || start === 0; start += step) {
      const end = Math.min(start + step, blob.size);
      entry.push(new Uint8Array(await blob.slice(start, end).arrayBuffer()), end === blob.size);
      if (failure) throw failure;
    }
  }
  zip.end();
  if (failure) throw failure;
  return saveFile(
    new Blob(parts, { type: 'application/zip' }),
    pagesZipFileName(projectName),
    caps,
  );
}

/** The share sheet for already-exported files. `unsupported` when the browser has none. */
export async function shareFile(
  blob: Blob,
  fileName: string,
  title: string,
  caps: Capabilities = browserCapabilities(),
): Promise<ShareOutcome> {
  return shareExportFiles([{ blob, fileName }], title, caps);
}

export async function shareExportFiles(
  files: readonly ExportFile[],
  title: string,
  caps: Capabilities = browserCapabilities(),
): Promise<ShareOutcome> {
  const prepared = files.map(toFile);
  if (!caps.canShareFiles(prepared)) return 'unsupported';
  return shareFiles(prepared, title);
}

/** Loads the PDF in a hidden same-origin iframe and calls its `print()`. False: it never loaded. */
function printViaIframe(blob: Blob): Promise<boolean> {
  const url = URL.createObjectURL(blob);
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText =
    'position:fixed;inset-block-end:0;inset-inline-end:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none';
  const cleanup = (): void => {
    frame.remove();
    URL.revokeObjectURL(url);
  };
  return new Promise<boolean>((resolve) => {
    const giveUp = setTimeout(() => {
      cleanup();
      resolve(false);
    }, IFRAME_LOAD_TIMEOUT_MS);
    frame.addEventListener('load', () => {
      clearTimeout(giveUp);
      const win = frame.contentWindow;
      try {
        if (!win) throw new Error('no frame window');
        win.addEventListener('afterprint', cleanup, { once: true });
        win.focus();
        win.print();
        // Some browsers never fire `afterprint` for a PDF frame; release memory regardless.
        setTimeout(cleanup, IFRAME_CLEANUP_MS);
        resolve(true);
      } catch {
        cleanup();
        resolve(false);
      }
    });
    frame.src = url;
    document.body.append(frame);
  });
}

/**
 * Prints a PDF: the browser print dialog where an iframe can drive it, the share sheet's Print
 * action on iOS/iPadOS, otherwise the PDF opened in a tab for the system viewer.
 * Printing to a saved printer without a dialog does not exist on the web.
 */
export async function printPdf(
  blob: Blob,
  fileName = 'Tibaeati.pdf',
  caps: Capabilities = browserCapabilities(),
): Promise<PrintOutcome> {
  const file = toFile({ blob, fileName });
  switch (choosePrintStrategy(caps, file)) {
    case 'iframe':
      return (await printViaIframe(blob)) ? 'dialog' : openBlob(blob);
    case 'share':
      return shareFiles([file], fileName);
    case 'open':
      return openBlob(blob);
  }
}
