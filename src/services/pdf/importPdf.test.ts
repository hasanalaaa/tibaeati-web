import { PDFDocument } from 'pdf-lib';
import { DomainError } from '@/domain/errors';
import { MAX_IMPORTED_PDF_PAGES, validatePdf } from './importPdf';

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
