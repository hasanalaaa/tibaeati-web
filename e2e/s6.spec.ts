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

  test('a portrait with a busy background and a side shadow gets classical hints (FACE-2)', async ({
    page,
  }) => {
    await openApp(page, '/mode/personalPhotos');
    const base64 = await page.evaluate(async () => {
      const canvas = new OffscreenCanvas(900, 1200);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2d context unavailable');
      ctx.fillStyle = '#dde1e6';
      ctx.fillRect(0, 0, 900, 1200);
      ctx.fillStyle = '#2f4a22';
      for (let x = 0; x < 200; x += 40) ctx.fillRect(x, 0, 20, 200);
      ctx.fillStyle = '#e0ac8c';
      ctx.beginPath();
      ctx.ellipse(450, 470, 170, 230, 0, 0, 2 * Math.PI);
      ctx.fill();
      ctx.fillStyle = '#705646';
      ctx.beginPath();
      ctx.ellipse(450, 470, 170, 230, 0, Math.PI / 2, (3 * Math.PI) / 2);
      ctx.fill();
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (const b of bytes) binary += String.fromCharCode(b);
      return btoa(binary);
    });
    await page
      .locator('input[type=file]')
      .first()
      .setInputFiles({
        name: 'p.png',
        mimeType: 'image/png',
        buffer: Buffer.from(base64, 'base64'),
      });
    await expect(page.getByText('تم توسيط الوجه تلقائياً')).toBeVisible();
    await expect(page.getByText('الخلفية ليست سادة')).toBeVisible();
    await expect(page.getByText('ظل قوي على جانب من الوجه')).toBeVisible();
  });
});
