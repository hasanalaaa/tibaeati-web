import { expect, openApp, readDownloadedPdf, seedCards, test } from './fixtures';

const cards = Array.from({ length: 10 }, (_, i) => ({
  kind: 'unified' as const,
  front: i % 2 === 0 ? '#1c898f' : '#64748b',
  back: '#d97706',
}));

test.describe('@p1 OUT', () => {
  test('manual duplex: a fronts PDF and a backs PDF, one page per sheet', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'chromium', 'downloads are read on Chromium');
    await openApp(page, '/');
    const id = await seedCards(page, { name: 'Manual', mode: 'unifiedOnly', cards });
    await openApp(page, `/project/${id}/preview`);
    await expect(page.getByRole('heading', { name: 'طابعتك لا تطبع على الوجهين؟' })).toBeVisible({
      timeout: 15_000,
    });
    for (const [name, file] of [
      ['ملف الوجوه PDF', 'Manual-fronts.pdf'],
      ['ملف الظهور PDF', 'Manual-backs.pdf'],
    ] as const) {
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name }).click();
      const done = await download;
      expect(done.suggestedFilename()).toBe(file);
      expect(await readDownloadedPdf(done)).toHaveLength(2);
    }
  });

  test('the iOS Home Screen app shows one Save / Print / Share button', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true });
      Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5 });
    });
    await openApp(page, '/');
    const id = await seedCards(page, {
      name: 'iOS',
      mode: 'unifiedOnly',
      cards: cards.slice(0, 2),
    });
    await openApp(page, `/project/${id}/preview`);
    await expect(page.getByRole('button', { name: 'حفظ / طباعة / مشاركة' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText('اختر «طباعة» أو «حفظ في الملفات»')).toBeVisible();
    await expect(page.getByRole('button', { name: 'طباعة', exact: true })).toHaveCount(0);
  });
});
