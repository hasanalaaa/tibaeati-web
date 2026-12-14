import { PDFDocument } from 'pdf-lib';
import { pdfNativeDpi } from './nativeDpi';
import { solidPng } from './testPdf';

describe('pdfNativeDpi', () => {
  it('reads the scan resolution of each page and 0 for pages without images', async () => {
    const doc = await PDFDocument.create();
    // A small PNG with A4's aspect stands in for a full-page scan.
    const a4 = await doc.embedPng(solidPng([200, 200, 200], 248, 351));
    const p1 = doc.addPage([595.28, 841.89]);
    p1.drawImage(a4, { x: 0, y: 0, width: 595.28, height: 841.89 });
    doc.addPage([595.28, 841.89]).drawText('vector only');
    const bytes = await doc.save();
    const dpis = await pdfNativeDpi(new Blob([bytes.slice().buffer]));
    expect(dpis).toEqual([30, 0]); // 351 px over 11.69 in
  });

  it('skips a malformed XObject entry instead of throwing', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595.28, 841.89]);
    page.node.newXObject('Bad', doc.context.register(doc.context.obj({ Subtype: 'Image' })));
    const bytes = await doc.save();
    expect(await pdfNativeDpi(new Blob([bytes.slice().buffer]))).toEqual([0]);
  });
});
