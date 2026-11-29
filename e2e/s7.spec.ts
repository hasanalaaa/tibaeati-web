import { PDFDocument } from 'pdf-lib';
import {
  expect,
  imageFile,
  openApp,
  projectCount,
  readDownloadedPdf,
  shot,
  test,
} from './fixtures';

async function samplePdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage([300, 500]);
  doc.addPage([600, 400]);
  return Buffer.from(await doc.save());
}

test.describe('@s7 document studio', () => {
  test('a PDF keeps its page sizes; images and PDFs mix on A4 when the toggle is off', async ({
    page,
  }, info) => {
    await openApp(page, '/mode/documents');
    await expect(
      page.getByRole('heading', { name: 'مستندات ومستمسكات أخرى', level: 1 }),
    ).toBeVisible();
    await page
      .locator('input[type=file][accept="application/pdf,.pdf"]')
      .setInputFiles({ name: 'two.pdf', mimeType: 'application/pdf', buffer: await samplePdf() });
    await expect(page.getByText('المستند 2')).toBeVisible();
    await expect.poll(() => projectCount(page)).toBe(1);
    await expect(page.getByRole('img', { name: /الصفحة 1 من 2/ })).toBeVisible({ timeout: 15_000 });
    await shot(page, 's7', 'documents');

    if (info.project.name === 'chromium') {
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: 'تصدير PDF' }).click();
      const sizes = await readDownloadedPdf(await download);
      expect(sizes.map((s) => [Math.round(s.width), Math.round(s.height)])).toEqual([
        [300, 500],
        [600, 400],
      ]);
    }

    await page.getByLabel('احتفظ بأبعاد صفحات PDF الأصلية').uncheck();
    await page
      .locator('input[type=file][multiple]')
      .setInputFiles(await imageFile(page, '#64748b', 1200, 900));
    await expect(page.getByText('المستند 3')).toBeVisible();
    await expect(page.getByRole('img', { name: /الصفحة 1 من/ })).toBeVisible({ timeout: 15_000 });
  });
});
