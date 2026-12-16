import { expect, openApp, readDownloadedPdf, seedCards, shot, test } from './fixtures';

const A4 = { width: 595.28, height: 841.89 };

test.describe('@s4 preview and export', () => {
  test('three complete cards give one sheet (front + back) and export a 2-page A4 PDF', async ({
    page,
  }, info) => {
    await openApp(page);
    const id = await seedCards(page, {
      name: 'معاينة',
      mode: 'unifiedOnly',
      cards: [
        { kind: 'unified', front: '#1c898f', back: '#d97706' },
        { kind: 'unified', front: '#2563eb', back: '#16a34a' },
        { kind: 'unified', front: '#9333ea', back: '#dc2626' },
      ],
    });
    await openApp(page, `/project/${id}/preview`);
    await expect(page.getByRole('heading', { name: 'المعاينة النهائية', level: 1 })).toBeVisible();
    const pages = page.locator('section[aria-labelledby="pages-title"] li');
    await expect(pages).toHaveCount(2);
    await expect(page.locator('canvas').nth(1)).toBeVisible();
    await shot(page, 's4', 'preview');

    await pages.first().getByRole('button').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await shot(page, 's4', 'inspector');
    await page.keyboard.press('Escape');

    if (info.project.name === 'chromium') {
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: 'حفظ PDF', exact: true }).click();
      const sizes = await readDownloadedPdf(await download);
      expect(sizes).toHaveLength(2);
      for (const size of sizes) {
        expect(size.width).toBeCloseTo(A4.width, 1);
        expect(size.height).toBeCloseTo(A4.height, 1);
      }
    }
  });

  test('a one-sided card warns but still exports; a missing image blocks export', async ({
    page,
  }) => {
    await openApp(page);
    const oneSided = await seedCards(page, {
      name: 'وجه فقط',
      mode: 'unifiedOnly',
      cards: [{ kind: 'unified', front: '#1c898f', back: null }],
    });
    await openApp(page, `/project/${oneSided}/preview`);
    await expect(page.getByRole('heading', { name: 'تنبيهات', level: 3 })).toBeVisible();
    await expect(page.getByRole('button', { name: /PDF/ }).first()).toBeEnabled();

    const missing = await seedCards(page, {
      name: 'صورة مفقودة',
      mode: 'unifiedOnly',
      cards: [{ kind: 'unified', front: '#1c898f', back: '#d97706' }],
    });
    await page.evaluate(async (projectId) => {
      const hook = (
        window as unknown as {
          __tibaeatiTest: {
            storage: () => {
              projects: {
                get: (id: string) => Promise<{ cards: { frontImageFileName?: string }[] }>;
              };
              blobs: { delete: (name: string) => Promise<void> };
            };
          };
        }
      ).__tibaeatiTest;
      const project = await hook.storage().projects.get(projectId);
      const name = project.cards[0]?.frontImageFileName;
      if (name) await hook.storage().blobs.delete(name);
    }, missing);
    await openApp(page, `/project/${missing}/preview`);
    await expect(page.getByRole('alert').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /PDF/ }).first()).toBeDisabled();
  });

  test('QA-P4: Print loads the PDF frame without a security-policy refusal', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'chromium', 'desktop print path');
    const refused: string[] = [];
    page.on('console', (m) => {
      if (/Content Security Policy|Refused to frame/i.test(m.text())) refused.push(m.text());
    });
    await openApp(page);
    const id = await seedCards(page, {
      name: 'طباعة',
      mode: 'unifiedOnly',
      cards: [{ kind: 'unified', front: '#1c898f', back: '#d97706' }],
    });
    await openApp(page, `/project/${id}/preview`);
    let framed = 0;
    page.on('frameattached', () => {
      framed += 1;
    });
    await page.getByRole('button', { name: 'طباعة', exact: true }).click();
    // The export runs first; then the hidden print frame is attached.
    await expect.poll(() => framed, { timeout: 60_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(2_000);
    expect(refused).toEqual([]);
  });
});
