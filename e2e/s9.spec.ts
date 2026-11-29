import type { Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { expect, imageFile, openApp, seedCards, shot, test } from './fixtures';

interface Calibration {
  xMM: number;
  yMM: number;
  scaleX: number;
  scaleY: number;
}

interface Hook {
  storage: () => {
    printers: {
      add: (profileId: string, nickname: string) => Promise<string>;
      current: () => Promise<{ savedPrinters: { calibration?: Calibration }[] }>;
    };
    projects: { get: (id: string) => Promise<{ cards: { frontImageFileName?: string }[] }> };
  };
}

const addPrinter = (page: Page): Promise<string> =>
  page.evaluate(() =>
    (window as unknown as { __tibaeatiTest: Hook }).__tibaeatiTest
      .storage()
      .printers.add('brotherDCPT720DW', ''),
  );

const savedCalibration = (page: Page): Promise<Calibration | undefined> =>
  page.evaluate(
    async () =>
      (
        await (window as unknown as { __tibaeatiTest: Hook }).__tibaeatiTest
          .storage()
          .printers.current()
      ).savedPrinters[0]?.calibration,
  );

/** A photo of a printed A4 test sheet (5 px/mm) with the 100 × 150 mm frame, drawn in the page. */
async function sheetPhoto(
  page: Page,
  name: string,
  options: { scaleX?: number; offsetXMM?: number; frame?: boolean } = {},
) {
  const base64 = await page.evaluate(async ({ scaleX = 1, offsetXMM = 0, frame = true }) => {
    const p = 5;
    const w = Math.round(210 * p);
    const h = Math.round(297 * p);
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2d context unavailable');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    if (frame) {
      const fw = 100 * scaleX * p;
      const fh = 150 * p;
      const x = (w - fw) / 2 + offsetXMM * p;
      const y = (h - fh) / 2;
      const t = 3;
      ctx.fillStyle = '#000';
      ctx.fillRect(x, y, fw, t);
      ctx.fillRect(x, y + fh - t, fw, t);
      ctx.fillRect(x, y, t, fh);
      ctx.fillRect(x + fw - t, y, t, fh);
    }
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    return btoa(binary);
  }, options);
  return { name, mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') };
}

test.describe('@s9 scan, verification, auto-calibration', () => {
  test('wizard refuses a blank sheet, then saves the measured scale and keeps X/Y (D11)', async ({
    page,
  }) => {
    await openApp(page, '/printers');
    const id = await addPrinter(page);
    await openApp(page, `/printers/${id}/calibration`);
    await page.getByRole('link', { name: 'معايرة آلية من صورة الورقة' }).click();
    await expect(page.getByRole('heading', { name: 'المعايرة الآلية', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'التالي: طباعة ورقة الاختبار' }).click();
    await page.getByRole('button', { name: 'طبعت الورقة — التالي: المسح' }).click();

    await page
      .getByLabel('اختيار صورة الورقة')
      .setInputFiles(await sheetPhoto(page, 'blank.png', { frame: false }));
    await expect(page.getByRole('alert')).toContainText('لم يتم العثور على إطار المرجع');
    expect(await savedCalibration(page)).toBeUndefined();
    await page.getByRole('button', { name: 'إعادة المحاولة بصورة أخرى' }).click();

    await page
      .getByLabel('اختيار صورة الورقة')
      .setInputFiles(await sheetPhoto(page, 'sheet.png', { scaleX: 1.01 }));
    await expect(page.getByText('العرض المقاس')).toBeVisible();
    await shot(page, 's9', 'wizard-result');
    await page.getByRole('button', { name: 'حفظ كـ Override لهذه الطابعة' }).click();
    await expect(page.getByText('تم حفظ المعايرة المقيسة')).toBeVisible();
    const saved = await savedCalibration(page);
    // The 640 px grid resolves ~0.5 % (Swift's own tests allow 1 %); direction must be right.
    expect(saved?.scaleX).toBeLessThan(1);
    expect(Math.abs((saved?.scaleX ?? 0) - 1 / 1.01)).toBeLessThan(0.01);
    expect(Math.abs((saved?.scaleY ?? 0) - 1)).toBeLessThan(0.01);
    // The profile's offsets (0.15 / −0.45) survive; Swift wrote 0 here.
    expect(saved?.xMM).toBe(0.15);
    expect(saved?.yMM).toBe(-0.45);
  });

  test('wizard reads a scan saved as PDF by a printer app', async ({ page }) => {
    await openApp(page, '/printers');
    const id = await addPrinter(page);
    const sheet = await sheetPhoto(page, 'sheet.png', { scaleX: 1.01 });
    const pdf = await PDFDocument.create();
    const a4 = pdf.addPage([595.28, 841.89]);
    a4.drawImage(await pdf.embedPng(sheet.buffer), { x: 0, y: 0, width: 595.28, height: 841.89 });
    await openApp(page, `/printers/${id}/wizard`);
    await page.getByRole('button', { name: 'التالي: طباعة ورقة الاختبار' }).click();
    await page.getByRole('button', { name: 'طبعت الورقة — التالي: المسح' }).click();
    await expect(page.getByText('امسح الورقة بتطبيق طابعتك')).toBeVisible();
    await page.getByLabel('اختيار صورة الورقة').setInputFiles({
      name: 'scan.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(await pdf.save()),
    });
    await expect(page.getByText('العرض المقاس')).toBeVisible({ timeout: 15_000 });
  });

  test('verify measures a drifted back and applies the in-window correction', async ({ page }) => {
    await openApp(page, '/');
    await addPrinter(page);
    const projectId = await seedCards(page, {
      name: 'تحقق',
      mode: 'unifiedOnly',
      cards: [{ kind: 'unified', front: '#1c898f', back: '#d97706' }],
    });
    await openApp(page, `/project/${projectId}/preview`);
    // Flat single-colour artwork grades C: the non-blocking quality warning arrives after load.
    await expect(page.getByText('جودة صور منخفضة')).toBeVisible();
    await page.getByRole('link', { name: 'تحقق من المطابقة بالمسح' }).click();
    await expect(page.getByRole('heading', { name: 'تحقق من المطابقة', level: 1 })).toBeVisible();
    const run = page.getByRole('button', { name: 'قياس الانحراف واستخراج التصحيح' });
    await expect(run).toBeDisabled();
    await page
      .getByLabel('اختيار صورة الوجه المطبوع')
      .setInputFiles(await sheetPhoto(page, 'f.png'));
    await page
      .getByLabel('اختيار صورة الظهر المطبوع')
      .setInputFiles(await sheetPhoto(page, 'b.png', { offsetXMM: 0.6 }));
    await run.click();
    await expect(page.getByText('تقرير المطابقة المقاس')).toBeVisible();
    await expect(page.getByText('داخل حدود الأمان')).toBeVisible();
    await shot(page, 's9', 'verify-report');
    await page.getByRole('button', { name: 'تطبيق التصحيح المقترح' }).click();
    await expect(page.getByText('تم تطبيق التصحيح المقيس')).toBeVisible();
    // Printed drift 0.6 mm already includes the profile's baked 0.15 mm: new X = −(0.6 − 0.15).
    const saved = await savedCalibration(page);
    expect(Math.abs((saved?.xMM ?? 0) + 0.45)).toBeLessThan(0.1);
  });

  test('one duplex scan PDF (front page 1, back page 2) fills both sides', async ({ page }) => {
    await openApp(page, '/');
    await addPrinter(page);
    const projectId = await seedCards(page, {
      name: 'تحقق PDF',
      mode: 'unifiedOnly',
      cards: [{ kind: 'unified', front: '#1c898f', back: '#d97706' }],
    });
    const pdf = await PDFDocument.create();
    for (const side of [
      await sheetPhoto(page, 'f.png'),
      await sheetPhoto(page, 'b.png', { offsetXMM: 0.6 }),
    ]) {
      pdf
        .addPage([595.28, 841.89])
        .drawImage(await pdf.embedPng(side.buffer), { x: 0, y: 0, width: 595.28, height: 841.89 });
    }
    await openApp(page, `/project/${projectId}/verify`);
    await page.getByLabel('اختيار صورة الوجه المطبوع').setInputFiles({
      name: 'duplex.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(await pdf.save()),
    });
    const run = page.getByRole('button', { name: 'قياس الانحراف واستخراج التصحيح' });
    await expect(run).toBeEnabled({ timeout: 15_000 });
    await run.click();
    await expect(page.getByText('تقرير المطابقة المقاس')).toBeVisible();
    await page.getByRole('button', { name: 'تطبيق التصحيح المقترح' }).click();
    const saved = await savedCalibration(page);
    // Page 2 (drifted 0.6 mm) was read as the back; page 1 twice would measure ~0.
    expect(Math.abs((saved?.xMM ?? 0) + 0.45)).toBeLessThan(0.1);
  });

  test('enhance keeps the original until "Keep", then swaps the file', async ({ page }) => {
    await openApp(page, '/mode/unifiedOnly');
    const first = page.locator('article').first();
    await first
      .locator('input[type=file]:not([capture])')
      .setInputFiles(await imageFile(page, '#1c898f'));
    await expect(first.getByText('جاهزة')).toBeVisible();
    await expect(page).toHaveURL(/#\/project\//);
    const projectId = /#\/project\/([^/?]+)/.exec(page.url())?.[1] ?? '';
    const frontFile = () =>
      page.evaluate(
        async (pid) =>
          (
            await (window as unknown as { __tibaeatiTest: Hook }).__tibaeatiTest
              .storage()
              .projects.get(pid)
          ).cards[0]?.frontImageFileName,
        projectId,
      );
    const before = await frontFile();

    await first.getByRole('button', { name: 'تعديل' }).click();
    await page.getByRole('button', { name: 'تحسين', exact: true }).click();
    const keep = page.getByRole('button', { name: 'احتفظ بالمحسّنة' });
    await expect(keep).toBeEnabled();
    await expect(page.getByText(/درجة الجودة:/)).toBeVisible();
    expect(await frontFile()).toBe(before);
    await shot(page, 's9', 'enhance');
    await keep.click();
    await expect(keep).toBeHidden();
    await expect.poll(frontFile).not.toBe(before);
  });
});
