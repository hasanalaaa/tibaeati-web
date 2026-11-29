import { setJpegDpi, setPngDpi } from './dpi';

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** A chunk with a zero CRC: setPngDpi copies other chunks without checking them. */
function chunk(type: string, data: number[]): number[] {
  const len = data.length;
  const length = [len >>> 24, (len >> 16) & 255, (len >> 8) & 255, len & 255];
  return [...length, ...Array.from(type, (c) => c.charCodeAt(0)), ...data, 0, 0, 0, 0];
}

const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (...chunks: number[][]) => new Uint8Array([...SIG, ...chunks.flat()]);
const IHDR = chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
const IDAT = chunk('IDAT', [1, 2, 3]);
const IEND = chunk('IEND', []);

function chunkTypes(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const types: string[] = [];
  for (let at = 8; at < bytes.length; at += 12 + view.getUint32(at)) {
    types.push(String.fromCharCode(...bytes.subarray(at + 4, at + 8)));
  }
  return types;
}

describe('setPngDpi', () => {
  it('adds pHYs right after IHDR with the right pixels per metre and CRC', () => {
    const out = setPngDpi(png(IHDR, IDAT, IEND), 72);
    expect(chunkTypes(out)).toEqual(['IHDR', 'pHYs', 'IDAT', 'IEND']);
    const at = 8 + IHDR.length;
    // 72 dpi = 2835 ppm (0x0b13); the well-known chunk ends in CRC 009a9c18.
    expect(hex(out.subarray(at, at + 21))).toBe('0000000970485973' + '00000b1300000b1301009a9c18');
  });

  it('replaces an existing pHYs instead of adding a second one', () => {
    const old = chunk('pHYs', [0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const out = setPngDpi(png(IHDR, old, IDAT, IEND), 600);
    expect(chunkTypes(out)).toEqual(['IHDR', 'pHYs', 'IDAT', 'IEND']);
    const view = new DataView(out.buffer);
    expect(view.getUint32(8 + IHDR.length + 8)).toBe(Math.round(600 / 0.0254));
  });

  it('refuses non-PNG and truncated input', () => {
    expect(() => setPngDpi(new Uint8Array([1, 2, 3]), 300)).toThrow();
    expect(() => setPngDpi(png(IHDR).subarray(0, 20), 300)).toThrow();
  });
});

describe('setJpegDpi', () => {
  const body = [0xff, 0xdb, 0x00, 0x02, 0xff, 0xd9];

  it('patches the density of an existing JFIF header', () => {
    const jfif = [
      0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00,
      0x01, 0x00, 0x00,
    ];
    const out = setJpegDpi(new Uint8Array([0xff, 0xd8, ...jfif, ...body]), 600);
    expect(out.length).toBe(2 + jfif.length + body.length);
    expect([...out.subarray(13, 18)]).toEqual([1, 0x02, 0x58, 0x02, 0x58]);
  });

  it('inserts a JFIF header when the encoder wrote none', () => {
    const out = setJpegDpi(new Uint8Array([0xff, 0xd8, ...body]), 300);
    expect(String.fromCharCode(...out.subarray(6, 11))).toBe('JFIF\0');
    expect([...out.subarray(13, 18)]).toEqual([1, 0x01, 0x2c, 0x01, 0x2c]);
    expect([...out.subarray(20)]).toEqual(body);
  });

  it('refuses non-JPEG input', () => {
    expect(() => setJpegDpi(new Uint8Array([0, 1]), 300)).toThrow();
  });
});
