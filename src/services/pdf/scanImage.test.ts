import { zlibSync } from 'fflate';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  concatTransformationMatrix,
  degrees,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
} from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { probeImageBytes } from '@/services/image/decode';
import { decodePngRegion, readPngInfo } from '@/services/image/pngRegion';
import { writeTestPng } from '@/services/image/testPng';
import { oversizeScanPages } from './scanImage';

const A4: [number, number] = [595.28, 841.89];
/** Test cap: anything above 1000 px counts as "too big for pdf.js". */
const CAP = 1000;

interface ImageSpec {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
  readonly dict: Record<string, unknown>;
}

async function pdfWith(
  images: readonly ImageSpec[],
  { size = A4, rotate = 0 }: { size?: [number, number]; rotate?: number } = {},
): Promise<Blob> {
  const doc = await PDFDocument.create();
  const page = doc.addPage(size);
  if (rotate) page.setRotation(degrees(rotate));
  for (const [i, image] of images.entries()) {
    const dict: Record<string, unknown> = {
      Type: 'XObject',
      Subtype: 'Image',
      Width: image.width,
      Height: image.height,
      BitsPerComponent: 8,
      ...image.dict,
    };
    const stream = doc.context.stream(image.data, dict as never);
    const ref = doc.context.register(stream);
    const name = page.node.newXObject(`Im${String(i)}`, ref);
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(size[0], 0, 0, size[1], 0, 0),
      drawObject(name),
      popGraphicsState(),
    );
  }
  const bytes = await doc.save();
  return new Blob([bytes.slice().buffer], { type: 'application/pdf' });
}

/** Gray A4-shaped image, 60 × 85 px, value = (x + 3y) & 255. */
const W = 60;
const H = 85;
const grayRows = () => {
  const raw = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) raw[y * W + x] = (x + 3 * y) & 255;
  return raw;
};

async function decodedGray(file: File) {
  const info = await readPngInfo(file);
  if (!info) throw new Error('not a PNG');
  const out = await decodePngRegion(file, info, {
    x: 0,
    y: 0,
    width: info.width,
    height: info.height,
  });
  return { info, values: Array.from({ length: W * H }, (_, i) => out.rgba[i * 4]) };
}

describe('SCAN-PDF oversize scan pages', () => {
  it('leaves pages pdf.js can draw alone (no image, or a small one)', async () => {
    const small = await pdfWith([
      {
        width: 10,
        height: 14,
        data: zlibSync(new Uint8Array(140)),
        dict: { Filter: 'FlateDecode', ColorSpace: 'DeviceGray' },
      },
    ]);
    expect(await oversizeScanPages(small, CAP)).toEqual([undefined]);
    const empty = await pdfWith([]);
    expect(await oversizeScanPages(empty, CAP)).toEqual([undefined]);
  });

  it('an unpredicted Flate gray scan becomes a PNG with the page density', async () => {
    const raw = grayRows();
    const pdf = await pdfWith([
      {
        width: W,
        height: H,
        data: zlibSync(raw),
        dict: { Filter: 'FlateDecode', ColorSpace: 'DeviceGray' },
      },
    ]);
    const [page] = await oversizeScanPages(pdf, CAP, 'scan');
    if (page?.kind !== 'image') throw new Error(`expected an image, got ${JSON.stringify(page)}`);
    expect(page.file.name).toBe('scan-1.png');
    expect(page.dpi).toBeCloseTo(W / (A4[0] / 72), 6);
    const { info, values } = await decodedGray(page.file);
    expect(info).toMatchObject({ width: W, height: H, colorType: 0, regionReadable: true });
    expect(values).toEqual([...raw]);
    const probe = probeImageBytes(new Uint8Array(await page.file.arrayBuffer()));
    expect(probe?.dpi).toBeCloseTo(page.dpi, 1);
  });

  it('PNG-predicted Flate RGB data goes into the PNG untouched', async () => {
    const rgb = (x: number, y: number) => [(x * 5) & 255, (y * 3) & 255, (x ^ y) & 255];
    const png = writeTestPng({
      width: W,
      height: H,
      colorType: 2,
      row: (y) => {
        const line = new Uint8Array(W * 3);
        for (let x = 0; x < W; x += 1) line.set(rgb(x, y), x * 3);
        return line;
      },
    });
    // The zlib stream of a PNG is its IDAT payloads joined.
    const bytes = new Uint8Array(await png.arrayBuffer());
    const view = new DataView(bytes.buffer);
    const parts: Uint8Array[] = [];
    for (let at = 8; at < bytes.length; at += 12 + view.getUint32(at)) {
      if (String.fromCharCode(...bytes.subarray(at + 4, at + 8)) === 'IDAT') {
        parts.push(bytes.subarray(at + 8, at + 8 + view.getUint32(at)));
      }
    }
    const zdata = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    parts.reduce((at, p) => (zdata.set(p, at), at + p.length), 0);
    const pdf = await pdfWith([
      {
        width: W,
        height: H,
        data: zdata,
        dict: {
          Filter: 'FlateDecode',
          ColorSpace: 'DeviceRGB',
          DecodeParms: { Predictor: 15, Colors: 3, BitsPerComponent: 8, Columns: W },
        },
      },
    ]);
    const [page] = await oversizeScanPages(pdf, CAP);
    if (page?.kind !== 'image') throw new Error('expected an image');
    const info = await readPngInfo(page.file);
    if (!info) throw new Error('not a PNG');
    const out = await decodePngRegion(page.file, info, { x: 7, y: 9, width: 3, height: 2 });
    expect([...out.rgba.subarray(0, 4)]).toEqual([...rgb(7, 9), 255]);
    expect([...out.rgba.subarray(20, 24)]).toEqual([...rgb(9, 10), 255]);
  });

  it('a JPEG (DCT) scan is passed through untouched, its density beside it', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const pdf = await pdfWith([
      { width: W, height: H, data: jpeg, dict: { Filter: 'DCTDecode', ColorSpace: 'DeviceRGB' } },
    ]);
    const [page] = await oversizeScanPages(pdf, CAP);
    if (page?.kind !== 'image') throw new Error('expected an image');
    expect(page.file.type).toBe('image/jpeg');
    // No JFIF header added: it would make an Adobe RGB-coded JPEG decode as YCbCr.
    expect([...new Uint8Array(await page.file.arrayBuffer())]).toEqual([...jpeg]);
    expect(page.dpi).toBeCloseTo(W / (A4[0] / 72), 6);
  });

  it('takes a one-element DecodeParms array; refuses RGB-coded JPEG and malformed parameters', async () => {
    const raw = grayRows();
    // PNG-predicted rows (filter 0 on each) of the same gray image.
    const predicted = new Uint8Array(H * (W + 1));
    for (let y = 0; y < H; y += 1) predicted.set(raw.subarray(y * W, (y + 1) * W), y * (W + 1) + 1);
    const flate = { Filter: ['FlateDecode'], ColorSpace: 'DeviceGray' };
    const ok = await pdfWith([
      {
        width: W,
        height: H,
        data: zlibSync(predicted),
        dict: {
          ...flate,
          DecodeParms: [{ Predictor: 15, Colors: 1, BitsPerComponent: 8, Columns: W }],
        },
      },
    ]);
    const [taken] = await oversizeScanPages(ok, CAP);
    if (taken?.kind !== 'image') throw new Error('expected an image');
    expect((await decodedGray(taken.file)).values).toEqual([...raw]);

    const rgbCoded = await pdfWith([
      {
        width: W,
        height: H,
        data: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
        dict: { Filter: 'DCTDecode', ColorSpace: 'DeviceRGB', DecodeParms: { ColorTransform: 0 } },
      },
    ]);
    expect((await oversizeScanPages(rgbCoded, CAP))[0]).toMatchObject({
      kind: 'refused',
      reason: 'encoding',
    });

    const twoParms = await pdfWith([
      { width: W, height: H, data: zlibSync(raw), dict: { ...flate, DecodeParms: [{}, {}] } },
    ]);
    expect((await oversizeScanPages(twoParms, CAP))[0]).toMatchObject({ kind: 'refused' });
  });

  it('refuses, with a reason, anything that is not plainly one full-page scan', async () => {
    const flate = { Filter: 'FlateDecode', ColorSpace: 'DeviceGray' };
    const one = { width: W, height: H, data: zlibSync(grayRows()), dict: flate };
    const reason = async (pdf: Blob) => {
      const [page] = await oversizeScanPages(pdf, CAP);
      return page?.kind === 'refused' ? page.reason : page?.kind;
    };
    expect(await reason(await pdfWith([one], { rotate: 90 }))).toBe('rotated');
    expect(await reason(await pdfWith([{ ...one, width: H, height: W }]))).toBe('notFullPage');
    expect(await reason(await pdfWith([one, one]))).toBe('several');
    expect(
      await reason(await pdfWith([{ ...one, dict: { ...flate, ColorSpace: 'DeviceCMYK' } }])),
    ).toBe('colorSpace');
    expect(await reason(await pdfWith([{ ...one, dict: { ...flate, Decode: [1, 0] } }]))).toBe(
      'mask',
    );
    expect(await reason(await pdfWith([{ ...one, dict: { ...flate, Filter: 'LZWDecode' } }]))).toBe(
      'encoding',
    );
  });

  it('reads an ICC-based gray space by its component count, like pdf.js', async () => {
    const doc = await PDFDocument.create();
    const profile = doc.context.register(doc.context.stream(new Uint8Array(4), { N: 1 }));
    const space = PDFArray.withContext(doc.context);
    space.push(PDFName.of('ICCBased'));
    space.push(profile);
    const raw = grayRows();
    const dict = PDFDict.withContext(doc.context);
    for (const [k, v] of [
      ['Type', PDFName.of('XObject')],
      ['Subtype', PDFName.of('Image')],
      ['Width', PDFNumber.of(W)],
      ['Height', PDFNumber.of(H)],
      ['BitsPerComponent', PDFNumber.of(8)],
      ['Filter', PDFName.of('FlateDecode')],
      ['ColorSpace', space],
    ] as const) {
      dict.set(PDFName.of(k), v);
    }
    const ref = doc.context.register(PDFRawStream.of(dict, zlibSync(raw)));
    const page = doc.addPage(A4);
    const name = page.node.newXObject('Im0', ref);
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(A4[0], 0, 0, A4[1], 0, 0),
      drawObject(name),
      popGraphicsState(),
    );
    const bytes = await doc.save();
    const [result] = await oversizeScanPages(new Blob([bytes.slice().buffer]), CAP);
    expect(result?.kind).toBe('image');
  });

  it('C1: an A4-shaped image drawn at half size is not the page', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage(A4);
    const ref = doc.context.register(
      doc.context.stream(zlibSync(grayRows()), {
        Type: 'XObject',
        Subtype: 'Image',
        Width: W,
        Height: H,
        BitsPerComponent: 8,
        ColorSpace: 'DeviceGray',
        Filter: 'FlateDecode',
      }),
    );
    const name = page.node.newXObject('Im0', ref);
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(A4[0] / 2, 0, 0, A4[1] / 2, 0, 0),
      drawObject(name),
      popGraphicsState(),
    );
    const bytes = await doc.save();
    expect((await oversizeScanPages(new Blob([bytes.slice().buffer]), CAP))[0]).toMatchObject({
      kind: 'refused',
      reason: 'notFullPage',
    });
  });

  it('C1: a page whose MediaBox does not start at 0,0 still counts as filled', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage(A4);
    page.setMediaBox(10, 10, A4[0], A4[1]);
    const ref = doc.context.register(
      doc.context.stream(zlibSync(grayRows()), {
        Type: 'XObject',
        Subtype: 'Image',
        Width: W,
        Height: H,
        BitsPerComponent: 8,
        ColorSpace: 'DeviceGray',
        Filter: 'FlateDecode',
      }),
    );
    const name = page.node.newXObject('Im0', ref);
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(A4[0], 0, 0, A4[1], 10, 10),
      drawObject(name),
      popGraphicsState(),
    );
    const bytes = await doc.save();
    expect((await oversizeScanPages(new Blob([bytes.slice().buffer]), CAP))[0]?.kind).toBe('image');
  });
});

describe('QA review: a bad object never refuses the whole file', () => {
  it('a broken XObject entry on a page without a big image leaves the page to pdf.js', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage(A4);
    // /XObject is a number, not a dictionary: pdf-lib throws when it is read.
    page.node.Resources()?.set(PDFName.of('XObject'), PDFNumber.of(7));
    const pdf = new Blob([(await doc.save()).slice().buffer], { type: 'application/pdf' });
    expect(await oversizeScanPages(pdf, CAP)).toEqual([undefined]);
  });

  it('a file pdf-lib cannot load is left to pdf.js instead of throwing', async () => {
    const pdf = new Blob(['%PDF-1.7\nnot really a pdf'], { type: 'application/pdf' });
    await expect(oversizeScanPages(pdf, CAP)).resolves.toEqual([]);
  });
});
