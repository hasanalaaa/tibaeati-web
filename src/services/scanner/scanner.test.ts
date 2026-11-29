import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ScannerError,
  formatScannerCode,
  normalizeScannerCode,
  scanFromPrinter,
  scannerStatus,
} from './index';

const CODE = 'Q0PW5V4RHMXF4FVR';

const reply = (status: number, body: unknown, type = 'application/json') =>
  vi.fn().mockResolvedValue(
    new Response(type === 'application/json' ? JSON.stringify(body) : (body as BodyInit), {
      status,
      headers: { 'content-type': type },
    }),
  );

async function errorCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ScannerError) return error.code;
    throw error;
  }
  return 'resolved';
}

describe('scanner service', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('normalises a typed pairing code and rejects bad ones', () => {
    expect(normalizeScannerCode('q0pw-5v4r hmxf-4fvr')).toBe(CODE);
    expect(normalizeScannerCode('QOPW-5V4R-HMXF-4FVR')).toBe(CODE); // O read as 0
    expect(normalizeScannerCode('Q0PW-5V4R-HMXF')).toBeUndefined();
    expect(normalizeScannerCode('')).toBeUndefined();
    expect(formatScannerCode(CODE)).toBe('Q0PW-5V4R-HMXF-4FVR');
  });

  it('sends the code as a bearer token and reads the status', async () => {
    const fetch = reply(200, { online: true, scanner: 'Brother DCP-T720DW' });
    vi.stubGlobal('fetch', fetch);
    await expect(scannerStatus(CODE)).resolves.toEqual({
      online: true,
      scanner: 'Brother DCP-T720DW',
    });
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('relay/status');
    expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${CODE}`);
  });

  it('returns the scan as a JPEG file', async () => {
    vi.stubGlobal('fetch', reply(200, new Uint8Array([0xff, 0xd8, 0xff]), 'image/jpeg'));
    const file = await scanFromPrinter(CODE);
    expect(file.type).toBe('image/jpeg');
    expect(file.name).toMatch(/^scan-.*\.jpg$/);
    expect(file.size).toBe(3);
  });

  it('maps relay failures to error codes', async () => {
    vi.stubGlobal('fetch', reply(503, { error: 'offline' }));
    expect(await errorCode(scanFromPrinter(CODE))).toBe('offline');
    vi.stubGlobal('fetch', reply(409, { error: 'busy' }));
    expect(await errorCode(scanFromPrinter(CODE))).toBe('busy');
    vi.stubGlobal('fetch', reply(502, { error: 'scannerUnreachable' }));
    expect(await errorCode(scanFromPrinter(CODE))).toBe('scanner');
    vi.stubGlobal('fetch', reply(404, 'Not found', 'text/plain'));
    expect(await errorCode(scanFromPrinter(CODE))).toBe('network');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    expect(await errorCode(scannerStatus(CODE))).toBe('network');
    expect(await errorCode(scannerStatus('short'))).toBe('invalidCode');
  });
});
