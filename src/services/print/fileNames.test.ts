import { pageImageFileName, pagesZipFileName, pdfFileName } from './fileNames';

describe('export file names', () => {
  it('sanitises the project name for the PDF', () => {
    expect(pdfFileName('بطاقات/أحمد: 1')).toBe('بطاقات-أحمد- 1.pdf');
    expect(pdfFileName('   ')).toBe('Tibaeati.pdf');
  });

  it('numbers PNG pages as sheet and side, front first', () => {
    expect(pageImageFileName('Cards', 0)).toBe('Cards-sheet01-front.png');
    expect(pageImageFileName('Cards', 1)).toBe('Cards-sheet01-back.png');
    expect(pageImageFileName('Cards', 2)).toBe('Cards-sheet02-front.png');
    expect(pageImageFileName('Cards', 21)).toBe('Cards-sheet11-back.png');
  });

  it('names the zip after the project', () => {
    expect(pagesZipFileName('a*b')).toBe('a-b-pages.zip');
  });
});
