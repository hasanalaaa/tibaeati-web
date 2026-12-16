import { PDFDocument } from 'pdf-lib';
import { expect, imageFile, openApp, test } from './fixtures';

interface Hook {
  storage: () => {
    blobs: { put: (...args: unknown[]) => Promise<string> };
    db: { blobs: { toArray: () => Promise<{ fileName: string; bytes: ArrayBuffer }[]> } };
  };
}

test.describe('@h7 import limits', () => {
  test('an image wider than 8000 px is stored at 8000 px', async ({ page }) => {
    await openApp(page, '/mode/unifiedOnly');
    await page
      .locator('article')
      .first()
      .locator('input[type=file]:not([capture])')
      .setInputFiles(await imageFile(page, '#1c898f', 9000, 600));
    await expect(page.locator('article').first().getByText('جاهزة')).toBeVisible({
      timeout: 15_000,
    });
    const widths = await page.evaluate(async () => {
      const hook = (window as unknown as { __tibaeatiTest: Hook }).__tibaeatiTest;
      const rows = await hook.storage().db.blobs.toArray();
      // PNG IHDR: width is the big-endian u32 at byte 16.
      return rows.map((r) => new DataView(r.bytes).getUint32(16));
    });
    expect(widths).toEqual([8000]);
  });

  test('a full disk mid-batch keeps none of the batch and says the storage is full', async ({
    page,
  }) => {
    await openApp(page, '/mode/documents');
    await page.evaluate(() => {
      const hook = (window as unknown as { __tibaeatiTest: Hook }).__tibaeatiTest;
      const blobs = hook.storage().blobs;
      const put = blobs.put.bind(blobs);
      let calls = 0;
      blobs.put = (...args) =>
        (calls += 1) === 1
          ? put(...args)
          : Promise.reject(new DOMException('full', 'QuotaExceededError'));
    });
    await page
      .locator('input[type=file][multiple]')
      .setInputFiles([
        await imageFile(page, '#64748b', 800, 600),
        await imageFile(page, '#d97706', 800, 600),
      ]);
    await expect(page.getByText('مساحة التخزين على هذا الجهاز ممتلئة')).toBeVisible();
    const count = await page.evaluate(async () => {
      const hook = (window as unknown as { __tibaeatiTest: Hook }).__tibaeatiTest;
      return (await hook.storage().db.blobs.toArray()).length;
    });
    expect(count).toBe(0);
  });
});

test('bulk import reports the limit even when the first 60 include duplicates', async ({
  page,
}) => {
  await openApp(page, '/mode/unifiedOnly');
  const file = await imageFile(page, '#1c898f', 120, 80);
  await page
    .locator('input[type=file][multiple]')
    .first()
    .setInputFiles(Array.from({ length: 61 }, (_, i) => ({ ...file, name: String(i) + '.png' })));
  await expect(page.getByText(/حد الاستيراد 60/)).toBeVisible();
});

test('bulk import reports when one PDF exceeds the image limit', async ({ page }) => {
  await openApp(page, '/mode/unifiedOnly');
  const pdf = await PDFDocument.create();
  for (let i = 0; i < 61; i++) pdf.addPage([12, 8]);
  await page
    .locator('input[type=file][multiple]')
    .first()
    .setInputFiles({
      name: 'pages.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(await pdf.save()),
    });
  await expect(page.getByText(/حد الاستيراد 60/)).toBeVisible({ timeout: 15000 });
});
