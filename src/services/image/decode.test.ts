import { setJpegDpi, setPngDpi } from '@/lib/dpi';
import { probeImage, probeImageBytes } from './decode';

const be16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const le16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];

function jpeg(width: number, height: number, orientation?: number): Uint8Array {
  const app1: number[] = [];
  if (orientation !== undefined) {
    // "Exif\0\0" + little-endian TIFF + IFD0 with one Orientation entry.
    const tiff = [
      0x49,
      0x49,
      0x2a,
      0x00,
      8,
      0,
      0,
      0,
      ...le16(1),
      ...le16(0x0112),
      ...le16(3),
      1,
      0,
      0,
      0,
      ...le16(orientation),
      0,
      0,
      0,
      0,
      0,
      0,
    ];
    const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    app1.push(0xff, 0xe1, ...be16(body.length + 2), ...body);
  }
  const sof = [
    0xff,
    0xc0,
    ...be16(17),
    8,
    ...be16(height),
    ...be16(width),
    3,
    1,
    0x22,
    0,
    2,
    0x11,
    1,
    3,
    0x11,
    1,
  ];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...be16(4), 0, 0, ...app1, ...sof, 0xff, 0xda]);
}

describe('probeImageBytes', () => {
  it('reads JPEG size and swaps it for EXIF orientations 5-8', () => {
    expect(probeImageBytes(jpeg(4032, 3024))).toEqual({
      format: 'jpeg',
      width: 4032,
      height: 3024,
      orientation: 1,
    });
    expect(probeImageBytes(jpeg(4032, 3024, 6))).toEqual({
      format: 'jpeg',
      width: 3024,
      height: 4032,
      orientation: 6,
    });
    expect(probeImageBytes(jpeg(4032, 3024, 3))?.width).toBe(4032);
  });

  it('reads the declared density of PNG (pHYs) and JPEG (JFIF), and none when absent', () => {
    // Signature + a complete IHDR chunk (length, type, 13 data bytes, CRC).
    const png = new Uint8Array(33);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(png.buffer).setUint32(16, 2480);
    new DataView(png.buffer).setUint32(20, 3508);
    expect(probeImageBytes(png)?.dpi).toBeUndefined();
    expect(probeImageBytes(setPngDpi(png, 300))?.dpi).toBeCloseTo(300, 1);
    expect(probeImageBytes(jpeg(1654, 2339))?.dpi).toBeUndefined();
    expect(probeImageBytes(setJpegDpi(jpeg(1654, 2339), 200))).toMatchObject({
      width: 1654,
      dpi: 200,
    });
  });

  it('reads PNG, GIF and WebP headers and rejects garbage', () => {
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(png.buffer).setUint32(16, 856);
    new DataView(png.buffer).setUint32(20, 540);
    expect(probeImageBytes(png)).toMatchObject({ format: 'png', width: 856, height: 540 });
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, ...le16(30), ...le16(40)]);
    expect(probeImageBytes(gif)).toMatchObject({ format: 'gif', width: 30, height: 40 });
    const webp = new Uint8Array(30);
    webp.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58]);
    webp.set([...le16(1999 & 0xffff), 0, ...le16(999 & 0xffff), 0], 24);
    expect(probeImageBytes(webp)).toMatchObject({ format: 'webp', width: 2000, height: 1000 });
    expect(probeImageBytes(new TextEncoder().encode('not an image'))).toBeUndefined();
    expect(probeImageBytes(new Uint8Array([0xff, 0xd8, 0xff]))).toBeUndefined();
  });

  it('reads the primary size and rotation of an iPhone HEIC', () => {
    const box = (type: string, body: number[]) => {
      const size = 8 + body.length;
      return [
        size >>> 24,
        (size >>> 16) & 255,
        (size >>> 8) & 255,
        size & 255,
        ...Array.from(type, (c) => c.charCodeAt(0)),
        ...body,
      ];
    };
    const u32 = (v: number) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
    const bytes = new Uint8Array([
      ...box('ftyp', [...Array.from('heic', (c) => c.charCodeAt(0)), 0, 0, 0, 0]),
      ...box('ispe', [0, 0, 0, 0, ...u32(512), ...u32(512)]),
      ...box('ispe', [0, 0, 0, 0, ...u32(8064), ...u32(6048)]),
      ...box('irot', [1]),
    ]);
    expect(probeImageBytes(bytes)).toMatchObject({ format: 'heif', width: 6048, height: 8064 });
  });
});

describe('QA-S4 JPEG frame past the probe window', () => {
  it('finds a 20000 × 20000 frame behind 600 KB of APP2 segments', async () => {
    const seg = (marker: number, body: Uint8Array) => {
      const out = new Uint8Array(4 + body.length);
      out.set([0xff, marker, ((body.length + 2) >> 8) & 0xff, (body.length + 2) & 0xff]);
      out.set(body, 4);
      return out;
    };
    const app2 = Array.from({ length: 10 }, () => seg(0xe2, new Uint8Array(60_000)));
    // SOF0: precision 8, height 20000, width 20000, 3 components.
    const sof = seg(
      0xc0,
      Uint8Array.of(8, 0x4e, 0x20, 0x4e, 0x20, 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1),
    );
    const blob = new Blob([Uint8Array.of(0xff, 0xd8), ...app2, sof, Uint8Array.of(0xff, 0xd9)], {
      type: 'image/jpeg',
    });
    expect(await probeImage(blob)).toMatchObject({ format: 'jpeg', width: 20000, height: 20000 });
  });
});
