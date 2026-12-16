import { PDFDocument, PDFName, PDFWriter } from 'pdf-lib';
import { DomainError } from '@/domain/errors';
import { boundedPageCount, MAX_IMPORTED_PDF_PAGES, validatePdf } from './importPdf';

async function onePagePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]).drawText('Tibaeati');
  return doc.save();
}

async function outcome(bytes: Uint8Array): Promise<number | 'refused'> {
  try {
    return await validatePdf(new Blob([bytes as Uint8Array<ArrayBuffer>]));
  } catch (error) {
    // A clean refusal is a DomainError; anything else would be a parser crash leaking out.
    expect(error).toBeInstanceOf(DomainError);
    return 'refused';
  }
}

describe('SEC-2 PDF open', () => {
  it('accepts a real PDF and refuses too many pages and giant pages', async () => {
    expect(await outcome(await onePagePdf())).toBe(1);
    const many = await PDFDocument.create();
    for (let i = 0; i <= MAX_IMPORTED_PDF_PAGES; i += 1) many.addPage([100, 100]);
    expect(await outcome(await many.save())).toBe('refused');
    const giant = await PDFDocument.create();
    giant.addPage([20_000, 100]);
    expect(await outcome(await giant.save())).toBe('refused');
  });

  it('fuzz: damaged and random bytes are refused cleanly or still read as 1 page', async () => {
    const pdf = await onePagePdf();
    let seed = 20_261_205;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    for (let i = 0; i < 80; i += 1) {
      const damaged = pdf.slice(0, i % 4 === 0 ? Math.floor(random() * pdf.length) : pdf.length);
      for (let f = 0; f < 1 + Math.floor(random() * 6); f += 1) {
        damaged[Math.floor(random() * damaged.length)] = Math.floor(random() * 256);
      }
      expect([1, 'refused']).toContain(await outcome(damaged));
    }
    for (let i = 0; i < 40; i += 1) {
      const noise = Uint8Array.from({ length: 1 + Math.floor(random() * 400) }, () =>
        Math.floor(random() * 256),
      );
      expect(await outcome(noise)).toBe('refused');
    }
  });
});

describe('QA-S3 page tree that shares nodes', () => {
  it('refuses a tiny file whose page tree expands to 10^8 pages, quickly', async () => {
    const doc = await PDFDocument.create();
    const ctx = doc.context;
    const leaf = ctx.register(ctx.obj({ Type: 'Page', MediaBox: [0, 0, 100, 100] }));
    let child = leaf;
    for (let level = 0; level < 8; level += 1) {
      child = ctx.register(
        ctx.obj({ Type: 'Pages', Kids: Array.from({ length: 10 }, () => child), Count: 10 }),
      );
    }
    doc.catalog.set(PDFName.of('Pages'), child);
    // Written straight from the object graph: pdf-lib's own save would count the pages too.
    const bytes = await PDFWriter.forContext(ctx, 50).serializeToBuffer();
    const started = performance.now();
    await expect(validatePdf(new Blob([bytes.slice().buffer]))).rejects.toBeInstanceOf(DomainError);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it('counts an ordinary tree exactly', async () => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 3; i += 1) doc.addPage([100, 100]);
    expect(boundedPageCount(doc, 100)).toBe(3);
  });
});

it('rejects inverted or empty crop boxes before preview', async () => {
  for (const width of [-12, 0]) {
    const doc = await PDFDocument.create();
    doc.addPage([100, 100]).setCropBox(20, 10, width, 50);
    expect(await outcome(await doc.save())).toBe('refused');
  }
});
