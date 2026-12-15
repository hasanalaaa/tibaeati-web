import { PDFDocument, degrees } from 'pdf-lib';
import { pdfNativeDpi } from './nativeDpi';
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

  it('an image in the resources that is never drawn counts for nothing', async () => {
    expect(
      await dpiOf(async (doc, page) => {
        const image = await scan(doc);
        page.node.newXObject('Unused', image.ref);
      }),
    ).toBe(0);
  });
});
