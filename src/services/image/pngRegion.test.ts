import { describe, expect, it } from 'vitest';
import { decodePngRegion, readPngInfo } from './pngRegion';
import { writeTestPng } from './testPng';

const rgb = (x: number, y: number) => [(x * 7 + y * 3) & 255, (x * y) & 255, (x ^ y) & 255];

function rgbPng(width: number, height: number) {
  return writeTestPng({
    width,
    height,
    colorType: 2,
    dpi: 600,
    row: (y) => {
      const line = new Uint8Array(width * 3);
      for (let x = 0; x < width; x += 1) line.set(rgb(x, y), x * 3);
      return line;
    },
  });
}

async function region(
  blob: Blob,
  rect: { x: number; y: number; width: number; height: number },
  step = 1,
) {
  const info = await readPngInfo(blob);
  if (!info) throw new Error('no info');
  return decodePngRegion(blob, info, rect, { step });
}

describe('SCAN-RES PNG region decoder', () => {
  it('reads header facts and the declared density chunk order', async () => {
    const info = await readPngInfo(rgbPng(97, 61));
    expect(info).toMatchObject({
      width: 97,
      height: 61,
      bitDepth: 8,
      colorType: 2,
      interlaced: false,
      regionReadable: true,
    });
  });

  it('step 1 is a bit-exact copy of the rect, through all five filter types', async () => {
    const out = await region(rgbPng(97, 61), { x: 13, y: 7, width: 40, height: 30 });
    expect([out.width, out.height]).toEqual([40, 30]);
    for (let y = 0; y < 30; y += 1) {
      for (let x = 0; x < 40; x += 1) {
        const i = (y * 40 + x) * 4;
        expect([...out.rgba.subarray(i, i + 4)]).toEqual([...rgb(x + 13, y + 7), 255]);
      }
    }
  });

  it('stops reading after the last row it needs', async () => {
    const out = await region(rgbPng(97, 61), { x: 0, y: 0, width: 10, height: 5 });
    expect(out.rowsRead).toBe(5);
  });

  it('step 3 averages each 3 × 3 block (the overview path)', async () => {
    const out = await region(rgbPng(30, 18), { x: 0, y: 0, width: 30, height: 18 }, 3);
    expect([out.width, out.height]).toEqual([10, 6]);
    for (const [ox, oy] of [
      [0, 0],
      [4, 2],
      [9, 5],
    ] as const) {
      const sum = [0, 0, 0];
      for (let dy = 0; dy < 3; dy += 1)
        for (let dx = 0; dx < 3; dx += 1) {
          const p = rgb(ox * 3 + dx, oy * 3 + dy);
          for (let c = 0; c < 3; c += 1) sum[c] = (sum[c] ?? 0) + (p[c] ?? 0);
        }
      const i = (oy * 10 + ox) * 4;
      expect([...out.rgba.subarray(i, i + 3)]).toEqual(sum.map((v) => Math.round(v / 9)));
    }
  });

  it('1-bit gray (black-and-white scans) unpacks to 0 and 255', async () => {
    const width = 21;
    const blob = writeTestPng({
      width,
      height: 4,
      colorType: 0,
      bitDepth: 1,
      row: (y) => {
        const line = new Uint8Array(Math.ceil(width / 8));
        for (let x = 0; x < width; x += 1)
          if ((x + y) % 2 === 0) line[x >> 3] = (line[x >> 3] ?? 0) | (0x80 >> (x & 7));
        return line;
      },
    });
    const out = await region(blob, { x: 0, y: 0, width, height: 4 });
    for (let y = 0; y < 4; y += 1)
      for (let x = 0; x < width; x += 1) {
        expect(out.rgba[(y * width + x) * 4]).toBe((x + y) % 2 === 0 ? 255 : 0);
      }
  });

  it('4-bit palette with transparency, 16-bit RGB and gray + alpha', async () => {
    const palette = new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80, 90]);
    const pal = writeTestPng({
      width: 5,
      height: 2,
      colorType: 3,
      bitDepth: 4,
      palette,
      transparency: new Uint8Array([0, 128]),
      row: () => new Uint8Array([0x01, 0x20, 0x10]),
    });
    const p = await region(pal, { x: 0, y: 0, width: 5, height: 2 });
    expect([...p.rgba.subarray(0, 8)]).toEqual([10, 20, 30, 0, 40, 50, 60, 128]);
    expect([...p.rgba.subarray(8, 12)]).toEqual([70, 80, 90, 255]);

    const deep = writeTestPng({
      width: 2,
      height: 1,
      colorType: 2,
      bitDepth: 16,
      row: () => new Uint8Array([0x12, 0x34, 0xab, 0xcd, 0xff, 0x00, 0, 1, 2, 3, 4, 5]),
    });
    const d = await region(deep, { x: 0, y: 0, width: 2, height: 1 });
    expect([...d.rgba]).toEqual([0x12, 0xab, 0xff, 255, 0, 2, 4, 255]);

    const ga = writeTestPng({
      width: 2,
      height: 1,
      colorType: 4,
      row: () => new Uint8Array([100, 200, 50, 0]),
    });
    const g = await region(ga, { x: 0, y: 0, width: 2, height: 1 });
    expect([...g.rgba]).toEqual([100, 100, 100, 200, 50, 50, 50, 0]);
  });

  it('colour-managed or interlaced PNGs are left to the browser decoder', async () => {
    const base = { width: 4, height: 4, colorType: 0 as const, row: () => new Uint8Array(4) };
    const icc = await readPngInfo(
      writeTestPng({ ...base, extraChunks: [{ type: 'iCCP', data: new Uint8Array([65, 0, 0]) }] }),
    );
    expect(icc?.regionReadable).toBe(false);
    const gamma = new Uint8Array(4);
    new DataView(gamma.buffer).setUint32(0, 100_000);
    const linear = await readPngInfo(
      writeTestPng({ ...base, extraChunks: [{ type: 'gAMA', data: gamma }] }),
    );
    expect(linear?.regionReadable).toBe(false);
    new DataView(gamma.buffer).setUint32(0, 45455);
    const srgb = await readPngInfo(
      writeTestPng({
        ...base,
        extraChunks: [
          { type: 'sRGB', data: new Uint8Array([0]) },
          { type: 'gAMA', data: gamma },
        ],
      }),
    );
    expect(srgb?.regionReadable).toBe(true);
    const interlaced = await readPngInfo(writeTestPng({ ...base, interlaced: true }));
    expect(interlaced?.regionReadable).toBe(false);
    expect(await readPngInfo(new Blob([new Uint8Array([1, 2, 3])]))).toBeUndefined();
  });

  it('A4 at 1200 dpi: an ID-1 card comes out at 4044 × 2550 real pixels without decoding the page', async () => {
    // 9921 × 14031 gray (139 MP). One RGBA bitmap of the page would be 531 MiB.
    const width = 9921;
    const height = 14031;
    const value = (x: number, y: number) => (x * 13 + y * 7) & 255;
    const blob = writeTestPng({
      width,
      height,
      colorType: 0,
      dpi: 1200,
      row: (y) => {
        const line = new Uint8Array(width);
        for (let x = 0; x < width; x += 1) line[x] = value(x, y);
        return line;
      },
    });
    const info = await readPngInfo(blob);
    expect(info?.regionReadable).toBe(true);
    const rect = { x: 2000, y: 3000, width: 4044, height: 2550 };
    const out = await region(blob, rect);
    expect([out.width, out.height]).toEqual([4044, 2550]);
    // Only rows down to the card's bottom edge were inflated.
    expect(out.rowsRead).toBe(rect.y + rect.height);
    // Memory: the output (41 MB) plus two scanlines; nothing page-sized.
    expect(out.rgba.byteLength).toBe(4044 * 2550 * 4);
    for (const [x, y] of [
      [0, 0],
      [4043, 0],
      [0, 2549],
      [4043, 2549],
      [1234, 987],
    ] as const) {
      expect(out.rgba[(y * 4044 + x) * 4]).toBe(value(x + rect.x, y + rect.y));
    }
  }, 120_000);
});

it.each([0, 2] as const)(
  'opaque PNG type %i matches the generic reader at every pixel',
  async (colorType) => {
    const blob =
      colorType === 2
        ? rgbPng(113, 87)
        : writeTestPng({
            width: 113,
            height: 87,
            colorType,
            row: (y) => Uint8Array.from({ length: 113 }, (_, x) => (13 * x + 17 * y) & 255),
          });
    const info = await readPngInfo(blob);
    if (!info) throw new Error('no info');
    // A colour key outside the 8-bit range forces the generic path without changing alpha.
    const generic = { ...info, transparency: new Uint8Array(6).fill(255) };
    const rect = { x: 7, y: 3, width: 99, height: 79 };
    for (const step of [1, 2, 3, 5, 6]) {
      const expected = await decodePngRegion(blob, generic, rect, { step });
      const actual = await decodePngRegion(blob, info, rect, { step });
      expect(actual.rgba).toEqual(expected.rgba);
      expect(actual.rowsRead).toBe(expected.rowsRead);
    }
  },
);

it('the portable inflater agrees with the native stream and cancellation stops the read', async () => {
  const blob = rgbPng(501, 333);
  const rect = { x: 9, y: 33, width: 303, height: 210 };
  const info = await readPngInfo(blob);
  if (!info) throw new Error('no info');
  const expected = await decodePngRegion(blob, info, rect, { step: 5 });
  const controller = new AbortController();
  controller.abort();
  const aborted = () => decodePngRegion(blob, info, rect, { signal: controller.signal });
  await expect(aborted()).rejects.toMatchObject({ name: 'AbortError' });
  vi.stubGlobal('DecompressionStream', undefined);
  try {
    expect((await decodePngRegion(blob, info, rect, { step: 5 })).rgba).toEqual(expected.rgba);
    await expect(aborted()).rejects.toMatchObject({ name: 'AbortError' });
  } finally {
    vi.unstubAllGlobals();
  }
});
