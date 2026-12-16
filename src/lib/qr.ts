import qrcode from 'qrcode-generator';

/**
 * QR module matrix (true = dark) for `payload`: byte mode with UTF-8 bytes, error correction M,
 * smallest version that fits, automatic mask. No quiet zone; callers add 4 modules.
 */
export function qrMatrix(payload: string): boolean[][] | undefined {
  if (payload === '') return undefined;
  const bytes = new TextEncoder().encode(payload);
  // qrcode-generator reads byte-mode data one char per byte: feed it the UTF-8 bytes as latin-1.
  const qr = qrcode(0, 'M');
  qr.addData(String.fromCharCode(...bytes), 'Byte');
  try {
    qr.make();
  } catch {
    // QA-E1: more data than the largest QR holds (~2331 bytes at level M).
    return undefined;
  }
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, row) =>
    Array.from({ length: n }, (_, col) => qr.isDark(row, col)),
  );
}
