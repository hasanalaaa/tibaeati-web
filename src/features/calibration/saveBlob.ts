import { downloadBlob } from '@/lib/download';

// TODO: use services/print once S4b lands; until then this is the whole delivery path.

/** Downloads the blob; where anchor downloads are unsupported, opens it in a new tab instead. */
export function saveOrOpenBlob(blob: Blob, fileName: string): void {
  if ('download' in HTMLAnchorElement.prototype) downloadBlob(blob, fileName);
  else openBlob(blob);
}

/** Opens the blob in a new tab (the viewer's own print and save controls take over). */
export function openBlob(blob: Blob): void {
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener');
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}
