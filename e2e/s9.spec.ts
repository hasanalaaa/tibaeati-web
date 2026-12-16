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

/**
 * A photo of one side of a printed A4 calibration sheet (5 px/mm): four 4 mm dots 22 mm in from
 * the corners plus the orientation dot. `edges`: the paper lies on a dark table (phone photo);
 * without it the image IS the page (flatbed scan). `back`: the dots sit where the back page prints
 * them (mirrored about the long edge, through the Brother profile's 0.8 / 1.2 mm offsets), plus
 * `driftXMM` of printer feed drift. `scaleX` stretches the print about the page centre.
 */
async function sheetPhoto(
  page: Page,
  name: string,
  options: {
    scaleX?: number;
    back?: boolean;
    driftXMM?: number;
    dots?: boolean;
    edges?: boolean;
  } = {},
) {
  const base64 = await page.evaluate(
    async ({ scaleX = 1, back = false, driftXMM = 0, dots = true, edges = true }) => {
      const p = 5;
      const border = edges ? 60 : 0;
      const w = 210 * p + 2 * border;
      const h = 297 * p + 2 * border;
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2d context unavailable');
      ctx.fillStyle = '#333';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#fff';
      ctx.fillRect(border, border, 210 * p, 297 * p);
      const nominal = [
        [22, 22],
        [188, 22],
        [188, 275],
        [22, 275],
        [36, 22],
      ];
      ctx.fillStyle = '#000';
      for (const [nx = 0, ny = 0] of dots ? nominal : []) {
        let x = 105 + (nx - 105) * scaleX;
        let y = ny;
        if (back) {
          x = 210 - nx + 0.8 + driftXMM;
          y = ny + 1.2;
        }
        ctx.beginPath();
        ctx.arc(border + x * p, border + y * p, 2 * p, 0, 2 * Math.PI);
        ctx.fill();
      }
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (const b of bytes) binary += String.fromCharCode(b);
      return btoa(binary);
    },
    options,
  );
  return { name, mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') };
}

const pick = (side: 'front' | 'back', sheet: number) =>
  `${side === 'front' ? 'اختيار صورة الوجه المطبوع' : 'اختيار صورة الظهر المطبوع'} · الورقة ${String(sheet)}`;

// Back printed 0.6 mm right of where the profile's 0.8 mm put it: full fix −0.6, 75 % step from 0.8.
const EXPECTED_X = 0.8 + 0.75 * (-0.6 - 0.8);
// No vertical feed drift, so the profile's 1.2 is itself the misalignment: full fix 0.
const EXPECTED_Y = 1.2 + 0.75 * (0 - 1.2);

test.describe('@s9 scan, verification, auto-calibration', () => {
  test('wizard refuses a sheet without dots, then saves the ruler scale and keeps X/Y (D11)', async ({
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
      .setInputFiles(await sheetPhoto(page, 'blank.png', { dots: false }));
    await expect(page.getByRole('alert')).toContainText('لم يُعثر على النقاط الأربع');
    expect(await savedCalibration(page)).toBeUndefined();
    await page.getByRole('button', { name: 'إعادة المحاولة بصورة أخرى' }).click();

    await page
      .getByLabel('اختيار صورة الورقة')
      .setInputFiles(await sheetPhoto(page, 'sheet.png', { scaleX: 1.01 }));
    // The photo pre-fills the ruler fields: the 150 mm line printed 1 % long reads 151.5.
    await expect(page.getByLabel('طول الخط الأفقي')).toHaveValue('151.5');
    await expect(page.getByLabel('طول الخط العمودي')).toHaveValue('150');
    await shot(page, 's9', 'wizard-result');
    await page.getByRole('button', { name: 'حفظ كتصحيح خاص بهذه الطابعة' }).click();
    await expect(page.getByText('تم حفظ المعايرة المقيسة')).toBeVisible();
    const saved = await savedCalibration(page);
    expect(Math.abs((saved?.scaleX ?? 0) - 150 / 151.5)).toBeLessThan(0.0002);
    expect(saved?.scaleY).toBe(1);
    // The profile's offsets (0.8 / 1.2) survive; Swift wrote 0 here.
    expect(saved?.xMM).toBe(0.8);
    expect(saved?.yMM).toBe(1.2);
  });

  test('wizard reads a scan saved as PDF by a printer app', async ({ page }) => {
    await openApp(page, '/printers');
    const id = await addPrinter(page);
    const sheet = await sheetPhoto(page, 'sheet.png', { scaleX: 1.01, edges: false });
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
    await expect(page.getByLabel('طول الخط الأفقي')).toHaveValue('151.5', { timeout: 15_000 });
    await expect(page.getByText('لم تظهر حواف الورقة')).toBeVisible();
  });

  test('verify averages two sheets and applies 75 % of the measured correction', async ({
    page,
  }) => {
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
    const front = await sheetPhoto(page, 'f.png');
    const back = await sheetPhoto(page, 'b.png', { back: true, driftXMM: 0.6 });
    await page.getByLabel(pick('front', 1)).setInputFiles(front);
    await page.getByLabel(pick('back', 1)).setInputFiles(back);
    await expect(run).toBeDisabled();
    await page.getByLabel(pick('front', 2)).setInputFiles(front);
    await page.getByLabel(pick('back', 2)).setInputFiles(back);
    await run.click();
    await expect(page.getByText('تقرير المطابقة المَقيسة')).toBeVisible();
    await expect(page.getByText('داخل حدود الأمان')).toBeVisible();
    await shot(page, 's9', 'verify-report');
    await page.getByRole('button', { name: 'تطبيق التصحيح المقترح' }).click();
    await expect(page.getByText('تم تطبيق التصحيح المقيس')).toBeVisible();
    const saved = await savedCalibration(page);
    expect(Math.abs((saved?.xMM ?? 0) - EXPECTED_X)).toBeLessThan(0.1);
    expect(Math.abs((saved?.yMM ?? 0) - EXPECTED_Y)).toBeLessThan(0.1);
  });

  test('one duplex scan PDF per sheet (front page 1, back page 2) fills both sides', async ({
    page,
  }) => {
    await openApp(page, '/');
    await addPrinter(page);
    const projectId = await seedCards(page, {
      name: 'تحقق PDF',
      mode: 'unifiedOnly',
      cards: [{ kind: 'unified', front: '#1c898f', back: '#d97706' }],
    });
    const pdf = await PDFDocument.create();
    for (const side of [
      await sheetPhoto(page, 'f.png', { edges: false }),
      await sheetPhoto(page, 'b.png', { back: true, driftXMM: 0.6, edges: false }),
    ]) {
      pdf
        .addPage([595.28, 841.89])
        .drawImage(await pdf.embedPng(side.buffer), { x: 0, y: 0, width: 595.28, height: 841.89 });
    }
    const file = {
      name: 'duplex.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(await pdf.save()),
    };
    await openApp(page, `/project/${projectId}/verify`);
    await page.getByLabel(pick('front', 1)).setInputFiles(file);
    await page.getByLabel(pick('front', 2)).setInputFiles(file);
    const run = page.getByRole('button', { name: 'قياس الانحراف واستخراج التصحيح' });
    await expect(run).toBeEnabled({ timeout: 15_000 });
    await run.click();
    // Rasterising both PDF pages twice runs past the 5 s default on CI's WebKit.
    await expect(page.getByText('تقرير المطابقة المَقيسة')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'تطبيق التصحيح المقترح' }).click();
    await expect(page.getByText('تم تطبيق التصحيح المقيس')).toBeVisible();
    // Page 2 (drifted 0.6 mm) was read as the back; page 1 twice would find no back dots.
    const saved = await savedCalibration(page);
    expect(Math.abs((saved?.xMM ?? 0) - EXPECTED_X)).toBeLessThan(0.1);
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
