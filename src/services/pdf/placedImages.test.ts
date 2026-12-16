import {
  PDFDict,
  PDFDocument,
  PDFName,
  concatTransformationMatrix,
  degrees,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
} from 'pdf-lib';
import { pdfNativeDpi } from './nativeDpi';
import { placedImages } from './placedImages';
import { solidPng } from './testPdf';

const A4: [number, number] = [595.28, 841.89];
const blobOf = async (doc: PDFDocument) => new Blob([(await doc.save()).slice().buffer]);

/** One page with `draw` applied; returns [new estimate, 1.9.3 estimate]. */
async function dpiOf(
  draw: (doc: PDFDocument, page: ReturnType<PDFDocument['addPage']>) => Promise<void>,
): Promise<number> {
  const doc = await PDFDocument.create();
  const page = doc.addPage(A4);
  await draw(doc, page);
  const [dpi] = await pdfNativeDpi(await blobOf(doc));
  return dpi ?? -1;
}

// 248 × 351 px over A4 (8.27 × 11.69 in) is 30 dpi.
const scan = (doc: PDFDocument) => doc.embedPng(solidPng([200, 200, 200], 248, 351));

describe('SCAN-PDF-DPI image density from where it is drawn (C1)', () => {
  it('a full-page scan: unchanged (30)', async () => {
    expect(
      await dpiOf(async (doc, page) => {
        page.drawImage(await scan(doc), { x: 0, y: 0, width: A4[0], height: A4[1] });
      }),
    ).toBe(30);
  });

  it('a scan covering the top half only: 30, not 21', async () => {
    expect(
      await dpiOf(async (doc, page) => {
        const half = await doc.embedPng(solidPng([200, 200, 200], 248, 175));
        page.drawImage(half, { x: 0, y: A4[1] / 2, width: A4[0], height: A4[1] / 2 });
      }),
    ).toBe(30);
  });

  it('an ID-1 card at 60 dpi drawn turned 90°: 60, not 17', async () => {
    const w = (85.6 / 25.4) * 72;
    const h = (53.98 / 25.4) * 72;
    expect(
      await dpiOf(async (doc, page) => {
        const card = await doc.embedPng(solidPng([10, 20, 30], 202, 127));
        page.drawImage(card, { x: 300, y: 100, width: w, height: h, rotate: degrees(90) });
      }),
    ).toBe(60);
  });

  it('a scan wrapped in a Form XObject: 30, not 0', async () => {
    const src = await PDFDocument.create();
    const inner = src.addPage(A4);
    inner.drawImage(await scan(src), { x: 0, y: 0, width: A4[0], height: A4[1] });
    expect(
      await dpiOf(async (doc, page) => {
        const [form] = await doc.embedPdf(await src.save());
        if (!form) throw new Error('no form');
        page.drawPage(form, { x: 0, y: 0, width: A4[0], height: A4[1] });
      }),
    ).toBe(30);
  });

  it('a scan drawn at twice the page (bleed): 15, not 30 (no upscaling)', async () => {
    expect(
      await dpiOf(async (doc, page) => {
        page.drawImage(await scan(doc), {
          x: -A4[0] / 2,
          y: -A4[1] / 2,
          width: A4[0] * 2,
          height: A4[1] * 2,
        });
      }),
    ).toBe(15);
  });

  it('a scan drawn at half size and turned 30°: 60', async () => {
    expect(
      await dpiOf(async (doc, page) => {
        page.drawImage(await scan(doc), {
          x: 200,
          y: 200,
          width: A4[0] / 2,
          height: A4[1] / 2,
          rotate: degrees(30),
        });
      }),
    ).toBe(60);
  });

  it('the largest drawn image decides, not the densest small one', async () => {
    expect(
      await dpiOf(async (doc, page) => {
        page.drawImage(await scan(doc), { x: 0, y: 0, width: A4[0], height: A4[1] });
        const logo = await doc.embedPng(solidPng([0, 0, 0], 300, 300));
        page.drawImage(logo, { x: 10, y: 10, width: 36, height: 36 }); // 600 dpi, half an inch
      }),
    ).toBe(30);
  });

  it('an image not found in the content stream keeps the old estimate (annotations, patterns)', async () => {
    expect(
      await dpiOf(async (doc, page) => {
        const image = await scan(doc);
        page.node.newXObject('Unused', image.ref);
      }),
    ).toBe(30);
  });

  it('MRC compact scan: a 30 dpi background and a 120 dpi text mask over the page give 120', async () => {
    expect(
      await dpiOf(async (doc, page) => {
        page.drawImage(await scan(doc), { x: 0, y: 0, width: A4[0], height: A4[1] });
        const mask = doc.context.register(
          doc.context.stream(new Uint8Array(Math.ceil(992 / 8) * 1403), {
            Type: 'XObject',
            Subtype: 'Image',
            Width: 992,
            Height: 1403,
            BitsPerComponent: 1,
            ImageMask: true,
          }),
        );
        const name = page.node.newXObject('Mask', mask);
        page.pushOperators(
          pushGraphicsState(),
          concatTransformationMatrix(A4[0], 0, 0, A4[1], 0, 0),
          drawObject(name),
          popGraphicsState(),
        );
      }),
    ).toBe(120);
  });

  it('reads #xx names as written in the file', async () => {
    expect(
      await dpiOf(async (doc, page) => {
        const image = await scan(doc);
        // The dict key /Im#2341 is the name "Im#41"; the content refers to it the same way.
        page.node.Resources()?.set(PDFName.of('XObject'), doc.context.obj({}));
        const xobjects = page.node.Resources()?.lookup(PDFName.of('XObject'), PDFDict);
        xobjects?.set(PDFName.of('Im#2341'), image.ref);
        const content = doc.context.register(
          doc.context.stream('q 595.28 0 0 841.89 0 0 cm /Im#2341 Do Q'),
        );
        page.node.set(PDFName.of('Contents'), content);
      }),
    ).toBe(30);
  });

  it('a Form drawn thousands of times over gives up fast and keeps the old estimate', async () => {
    const started = Date.now();
    const dpi = await dpiOf(async (doc, page) => {
      const image = await scan(doc);
      page.node.newXObject('Scan', image.ref);
      let child = doc.context.register(
        doc.context.stream('q 595.28 0 0 841.89 0 0 cm /I Do Q', {
          Type: 'XObject',
          Subtype: 'Form',
          BBox: [0, 0, 595.28, 841.89],
          Resources: { XObject: { I: image.ref } },
        }),
      );
      for (let level = 0; level < 7; level += 1) {
        child = doc.context.register(
          doc.context.stream('/F Do '.repeat(12), {
            Type: 'XObject',
            Subtype: 'Form',
            BBox: [0, 0, 595.28, 841.89],
            Resources: { XObject: { F: child } },
          }),
        );
      }
      const top = page.node.newXObject('Top', child);
      page.pushOperators(drawObject(top));
    });
    expect(Date.now() - started).toBeLessThan(10_000);
    // 12^7 walks were refused; the page-size estimate (the image in its resources) stands.
    expect(dpi).toBe(30);
  });
});

describe('QA-S1 content byte budget', () => {
  it('a small file drawing a Form full of comment many times stops early instead of freezing', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    // 4 MB of comment, compressed to a few KB, drawn 20 times: 80 MB to scan for one page.
    const comment = new Uint8Array(4 * 1024 * 1024).fill(0x41);
    comment[0] = 0x25;
    const form = doc.context.flateStream(comment, {
      Type: 'XObject',
      Subtype: 'Form',
      BBox: [0, 0, 1, 1],
    });
    const name = page.node.newXObject('F0', doc.context.register(form));
    page.pushOperators(...Array.from({ length: 20 }, () => drawObject(name)));
    const loaded = await PDFDocument.load(await doc.save());
    const [first] = loaded.getPages();
    if (!first) throw new Error('no page');
    const started = performance.now();
    expect(() => placedImages(loaded.context, first.node)).toThrow('content too large');
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
