import type { Page } from '@playwright/test';
import { expect, openApp, readDownloadedPdf, seedCards, shot, test } from './fixtures';

interface PrinterStateLike {
  savedPrinters: {
    id: string;
    calibration?: { xMM: number };
    printableMarginsMM?: { topMM: number };
    toneByPaper?: Record<string, { gamma: number; warmth: number }>;
  }[];
  activePrinterId?: string;
}

async function printerState(page: Page): Promise<PrinterStateLike> {
  return page.evaluate(() =>
    (
      window as unknown as {
        __tibaeatiTest: {
          storage: () => { printers: { current: () => Promise<PrinterStateLike> } };
        };
      }
    ).__tibaeatiTest
      .storage()
      .printers.current(),
  );
}

test.describe('@s5 printers and calibration', () => {
  test('add two printers, activate the second, calibrate it, persist, clear', async ({
    page,
  }, info) => {
    await openApp(page, '/printers');
    for (const nickname of ['المكتب', 'البيت']) {
      await page.getByRole('button', { name: 'إضافة طابعة' }).first().click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('radio').first().check();
      await dialog.getByLabel('اسم طابعتك (اختياري)').fill(nickname);
      await dialog.getByRole('button', { name: 'إضافة', exact: true }).click();
      await expect(dialog).toBeHidden();
    }
    expect((await printerState(page)).savedPrinters).toHaveLength(2);
    await shot(page, 's5', 'printers');

    const second = (await printerState(page)).savedPrinters[1];
    if (!second) throw new Error('second printer missing');
    await openApp(page, `/printers/${second.id}/calibration`);
    await expect(page.getByRole('heading', { name: 'معايرة الدوبلكس', level: 1 })).toBeVisible();

    if (info.project.name === 'chromium') {
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: 'إنشاء وطباعة ورقة الاختبار' }).click();
      expect(await readDownloadedPdf(await download)).toHaveLength(2);
      // CAL-PAPER: a sheet for Letter paper is laid out on Letter (612 × 792 pt), not A4.
      await page.getByLabel('الورق الموجود في الطابعة').selectOption('letter');
      const letter = page.waitForEvent('download');
      await page.getByRole('button', { name: 'إنشاء وطباعة ورقة الاختبار' }).click();
      const sizes = await readDownloadedPdf(await letter);
      expect(sizes.map((s) => [Math.round(s.width), Math.round(s.height)])).toEqual([
        [612, 792],
        [612, 792],
      ]);
    }

    // CAL-FIT: a 144 mm reading on the 150 mm line is a Fit-to-page print, refused with advice.
    await page.getByLabel(/^الطول الأفقي المطبوع/).fill('144');
    await page.getByRole('button', { name: 'حساب تصحيح التمدد تلقائياً' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'ملاءمة للصفحة' })).toBeVisible();
    await expect(page.getByLabel(/^مقياس أفقي/)).toHaveValue(/^1(\.0+)?$/);
    await page.getByLabel(/^الطول الأفقي المطبوع/).fill('150.75');
    await page.getByRole('button', { name: 'حساب تصحيح التمدد تلقائياً' }).click();
    await expect(page.getByLabel(/^مقياس أفقي/)).toHaveValue(/^0\.995/);

    await page.getByLabel(/^أفقي \(/).fill('0.5');
    await page.getByRole('button', { name: 'تطبيق المعايرة' }).click();
    await expect
      .poll(async () => (await printerState(page)).savedPrinters[1]?.calibration?.xMM)
      .not.toBeUndefined();
    await shot(page, 's5', 'calibration');

    await page.reload();
    await page.waitForFunction(() => '__tibaeatiTest' in window);
    expect((await printerState(page)).savedPrinters[1]?.calibration).toBeDefined();

    await page.getByRole('button', { name: 'مسح المعايرة المحفوظة' }).click();
    const confirm = page.getByRole('dialog');
    if (await confirm.isVisible()) await confirm.getByRole('button').last().click();
    await expect
      .poll(async () => (await printerState(page)).savedPrinters[1]?.calibration)
      .toBeUndefined();
  });

  test('measured printable margins warn in preview when a card reaches into them (PRN-AREA)', async ({
    page,
  }) => {
    await openApp(page, '/');
    const id = await page.evaluate(() =>
      (
        window as unknown as {
          __tibaeatiTest: {
            storage: () => { printers: { add: (p: string, n: string) => Promise<string> } };
          };
        }
      ).__tibaeatiTest
        .storage()
        .printers.add('brotherDCPT720DW', ''),
    );
    const projectId = await seedCards(page, {
      name: 'هوامش',
      mode: 'unifiedOnly',
      cards: [{ kind: 'unified', front: '#1c898f', back: '#d97706' }],
    });
    await openApp(page, `/project/${projectId}/preview`);
    await expect(page.getByText('جودة صور منخفضة')).toBeVisible();
    await expect(page.getByText('بطاقات خارج مساحة الطباعة')).toBeHidden();

    await openApp(page, `/printers/${id}/calibration`);
    for (const side of ['الهامش العلوي', 'الهامش الأيمن', 'الهامش السفلي', 'الهامش الأيسر']) {
      await page.getByLabel(side).fill('15');
    }
    await page.getByRole('button', { name: 'حفظ الهوامش' }).click();
    await expect
      .poll(async () => (await printerState(page)).savedPrinters[0]?.printableMarginsMM?.topMM)
      .toBe(15);

    await openApp(page, `/project/${projectId}/preview`);
    await expect(page.getByText('بطاقات خارج مساحة الطباعة')).toBeVisible();
  });

  test('prints the colour strip and keeps the picked tone per paper (COLOR)', async ({ page }) => {
    await openApp(page, '/');
    const id = await page.evaluate(() =>
      (
        window as unknown as {
          __tibaeatiTest: {
            storage: () => { printers: { add: (p: string, n: string) => Promise<string> } };
          };
        }
      ).__tibaeatiTest
        .storage()
        .printers.add('brotherDCPT720DW', ''),
    );
    await openApp(page, `/printers/${id}/calibration`);
    const strip = page.waitForEvent('download');
    await page.getByRole('button', { name: 'اطبع شريط الألوان' }).click();
    expect(await readDownloadedPdf(await strip)).toHaveLength(1);

    // Nothing picked yet: the measured DCP-T720DW default (cell 4, neutral) is shown in use.
    await expect(page.getByText(/التصحيح المقاس لهذا الطراز/)).toBeVisible();
    await expect(
      page.getByRole('radiogroup', { name: 'الصف الأفضل' }).getByRole('radio', { name: '4' }),
    ).toBeChecked();
    await page
      .getByRole('radiogroup', { name: 'الصف الأفضل' })
      .getByRole('radio', { name: '4' })
      .check();
    await page
      .getByRole('radiogroup', { name: 'العمود الأفضل' })
      .getByRole('radio', { name: 'بارد' })
      .check();
    await page.getByRole('button', { name: 'احفظ الاختيار' }).click();
    await expect
      .poll(async () => (await printerState(page)).savedPrinters[0]?.toneByPaper?.a4)
      .toEqual({ gamma: 0.91, contrast: -0.1, warmth: -0.06 });

    // The toned export still produces every page.
    const projectId = await seedCards(page, {
      name: 'ألوان',
      mode: 'unifiedOnly',
      cards: [{ kind: 'unified', front: '#1c898f', back: '#d97706' }],
    });
    await openApp(page, `/project/${projectId}/preview`);
    const pdf = page.waitForEvent('download');
    await page.getByRole('button', { name: 'حفظ PDF', exact: true }).click();
    expect(await readDownloadedPdf(await pdf)).toHaveLength(2);
  });
});
