import { Zlib } from 'fflate';

/**
 * Test-only PNG writer: synthetic scans with a chosen filter per row and an optional pHYs density,
 * written row by row so a full A4 1200 dpi page never sits in memory. Not bundled (tests and e2e
 * import it directly).
 */

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(parts: readonly Uint8Array[]): number {
  let c = 0xffffffff;
  for (const p of parts) for (const b of p) c = (CRC[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  const name = new Uint8Array(Array.from({ length: 4 }, (_, i) => type.charCodeAt(i)));
  out.set(name, 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32([name, data]));
  return out;
}

export interface TestPngOptions {
  readonly width: number;
  readonly height: number;
  /** 0 gray, 2 RGB, 3 palette, 4 gray+alpha, 6 RGBA. */
  readonly colorType: 0 | 2 | 3 | 4 | 6;
  readonly bitDepth?: number;
  readonly dpi?: number;
  readonly palette?: Uint8Array;
  readonly transparency?: Uint8Array;
  readonly extraChunks?: readonly { type: string; data: Uint8Array }[];
  readonly interlaced?: boolean;
  /** Raw (unfiltered) bytes of row `y`, in PNG sample layout. */
  row(y: number): Uint8Array;
}

/** Filter type used for row `y`: all five, in turn, so every unfilter path is exercised. */
export const filterFor = (y: number): number => y % 5;

function filterRow(type: number, line: Uint8Array, prev: Uint8Array, bpp: number): Uint8Array {
  const out = new Uint8Array(line.length + 1);
  out[0] = type;
  for (let i = 0; i < line.length; i += 1) {
    const a = i >= bpp ? (line[i - bpp] ?? 0) : 0;
    const b = prev[i] ?? 0;
    const c = i >= bpp ? (prev[i - bpp] ?? 0) : 0;
    let pred = 0;
    if (type === 1) pred = a;
    else if (type === 2) pred = b;
    else if (type === 3) pred = (a + b) >> 1;
    else if (type === 4) {
      const p = a + b - c;
      const pa = Math.abs(p - a);
      const pb = Math.abs(p - b);
      const pc = Math.abs(p - c);
      pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    }
    out[i + 1] = ((line[i] ?? 0) - pred) & 0xff;
  }
  return out;
}

export function writeTestPng(o: TestPngOptions): Blob {
  const depth = o.bitDepth ?? 8;
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[o.colorType];
  const bpp = Math.max(1, (channels * depth) >> 3);
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, o.width);
  v.setUint32(4, o.height);
  ihdr.set([depth, o.colorType, 0, 0, o.interlaced ? 1 : 0], 8);
  const parts: Uint8Array[] = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])];
  parts.push(chunk('IHDR', ihdr));
  for (const extra of o.extraChunks ?? []) parts.push(chunk(extra.type, extra.data));
  if (o.dpi) {
    const phys = new Uint8Array(9);
    const ppm = Math.round(o.dpi / 0.0254);
    new DataView(phys.buffer).setUint32(0, ppm);
    new DataView(phys.buffer).setUint32(4, ppm);
    phys[8] = 1;
    parts.push(chunk('pHYs', phys));
  }
  if (o.palette) parts.push(chunk('PLTE', o.palette));
  if (o.transparency) parts.push(chunk('tRNS', o.transparency));
  const idat: Uint8Array[] = [];
  const z = new Zlib({ level: 1 }, (data) => {
    // Several IDAT chunks, as real encoders write them.
    idat.push(chunk('IDAT', data));
  });
  let prev: Uint8Array = new Uint8Array(0);
  for (let y = 0; y < o.height; y += 1) {
    const line = o.row(y);
    if (prev.length !== line.length) prev = new Uint8Array(line.length);
    z.push(filterRow(filterFor(y), line, prev, bpp));
    prev = line;
  }
  z.push(new Uint8Array(0), true);
  parts.push(...idat, chunk('IEND', new Uint8Array(0)));
  return new Blob(parts as BlobPart[], { type: 'image/png' });
}
