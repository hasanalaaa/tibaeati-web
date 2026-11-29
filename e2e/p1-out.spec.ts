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

  test('a printer set to manual duplex puts the two-file flow first (PRN-2)', async ({ page }) => {
    await openApp(page, '/');
    await page.evaluate(() =>
      (
        window as unknown as {
          __tibaeatiTest: {
            storage: () => { printers: { add: (p: string, n: string) => Promise<string> } };
          };
        }
      ).__tibaeatiTest
        .storage()
        .printers.add('brotherDCPT720DW', 'Office'),
    );
    await openApp(page, '/printers');
    const toggle = page.getByRole('switch', { name: 'تطبع على وجه واحد فقط (أقلب الورق بيدي)' });
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();
    const id = await seedCards(page, {
      name: 'Hand',
      mode: 'unifiedOnly',
      cards: cards.slice(0, 2),
    });
    await openApp(page, `/project/${id}/preview`);
    const headings = page.getByRole('heading', { level: 2 });
    await expect(page.getByText('طابعتك الحالية مضبوطة على الطباعة اليدوية')).toBeVisible({
      timeout: 15_000,
    });
    const order = await headings.allInnerTexts();
    const manual = order.indexOf('طابعتك لا تطبع على الوجهين؟');
    expect(manual).toBeGreaterThanOrEqual(0);
    expect(manual).toBeLessThan(order.indexOf('التحقق من تطابق الوجه والظهر'));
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
