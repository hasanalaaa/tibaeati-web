/**
 * Printer scanner through the relay (relay/index.ts) and the helper on a home computer
 * (public/helper/tibaeati-scan.mjs). The browser cannot talk to the scanner itself.
 */

const CODE = /^[0-9A-HJKMNP-TV-Z]{16}$/;

export type ScannerErrorCode =
  'invalidCode' | 'offline' | 'busy' | 'timeout' | 'network' | 'scanner';

export class ScannerError extends Error {
  constructor(readonly code: ScannerErrorCode) {
    super(code);
  }
}

/** Accepts the code as typed ("q0pw-5v4r …"); Crockford reads O as 0 and I/L as 1. */
export function normalizeScannerCode(input: string): string | undefined {
  const code = input
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return CODE.test(code) ? code : undefined;
}

export const formatScannerCode = (code: string): string => code.replace(/(.{4})(?=.)/g, '$1-');

async function call(code: string, path: string, init: RequestInit = {}): Promise<Response> {
  if (!CODE.test(code)) throw new ScannerError('invalidCode');
  let response: Response;
  try {
    const headers = new Headers(init.headers);
    headers.set('authorization', `Bearer ${code}`);
    response = await fetch(`relay/${path}`, { ...init, cache: 'no-store', headers });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ScannerError('network');
  }
  if (response.ok) return response;
  const body = (await response.json().catch(() => ({}))) as { error?: unknown };
  const known: readonly ScannerErrorCode[] = ['offline', 'busy', 'timeout'];
  const reported = known.find((c) => c === body.error);
  if (reported) throw new ScannerError(reported);
  if (response.status === 401) throw new ScannerError('invalidCode');
  // Helper-side failures carry an error code; anything else means the relay was not reached.
  throw new ScannerError(response.status >= 500 && body.error ? 'scanner' : 'network');
}

export interface ScannerStatus {
  readonly online: boolean;
  readonly scanner: string | null;
}

export async function scannerStatus(code: string, signal?: AbortSignal): Promise<ScannerStatus> {
  const response = await call(code, 'status', signal ? { signal } : {});
  return (await response.json()) as ScannerStatus;
}

/** One flatbed scan of the whole glass at 300 dpi, returned as a JPEG file. */
export async function scanFromPrinter(code: string, signal?: AbortSignal): Promise<File> {
  const response = await call(code, 'scan', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ resolution: 300, color: 'RGB24' }),
    ...(signal ? { signal } : {}),
  });
  const blob = await response.blob();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return new File([blob], `scan-${stamp}.jpg`, { type: blob.type || 'image/jpeg' });
}
