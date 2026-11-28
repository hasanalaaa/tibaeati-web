import {
  expect,
  imageFile,
  openApp,
  projectCount,
  readDownloadedPdf,
  shot,
  test,
} from './fixtures';

test.describe('@s6 personal photos', () => {
  test('import a portrait, adjust it, save, export one A4 page', async ({ page }, info) => {
    await openApp(page, '/mode/personalPhotos');
    await expect(page.getByRole('heading', { name: 'الصور الشخصية', level: 1 })).toBeVisible();
    expect(await projectCount(page)).toBe(0);
    await page
      .locator('input[type=file]')
      .first()
      .setInputFiles(await imageFile(page, '#94a3b8', 900, 1200));
    await expect(page.getByRole('heading', { name: 'ضبط التأطير' })).toBeVisible();
    await expect.poll(() => projectCount(page)).toBe(1);
    await page.getByRole('button', { name: 'تحريك للأعلى' }).click();
    await expect(page.getByText(/الدقة الفعلية بعد القص/)).toBeVisible();
    await shot(page, 's6', 'photos');
    if (info.project.name === 'chromium') {
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: 'حفظ PDF' }).click();
      const sizes = await readDownloadedPdf(await download);
      expect(sizes).toHaveLength(1);
      expect(sizes[0]?.width).toBeCloseTo(595.28, 1);
    }
  });
});
