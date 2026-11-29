import type { Page } from '@playwright/test';
import { setPngDpi } from '../src/lib/dpi';
import { expect, openApp, shot, test } from './fixtures';

const MM = { width: 210, height: 297 };

test.describe('@p1 SCAN-EDITOR', () => {
  test('adds a box and places its four corners with taps only', async ({ page }) => {
    await openApp(page, '/');
    // A 150 dpi A4 scan with one card in the lower half; the top half is empty lid.
    const png = await page.evaluate(async () => {
      const p = 150 / 25.4;
      const canvas = new OffscreenCanvas(Math.round(210 * p), Math.round(297 * p));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2d context unavailable');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#1c4f8f';
      ctx.fillRect(100 * p, 200 * p, 85.6 * p, 53.98 * p);
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
      let binary = '';
      for (const b of bytes) binary += String.fromCharCode(b);
      return btoa(binary);
    });
    await page.getByRole('link', { name: /ملف ممسوح ضوئياً/ }).click();
    await page.getByLabel('اختيار ملف PDF أو صور').setInputFiles({
      name: 'scan.png',
      mimeType: 'image/png',
      buffer: Buffer.from(png, 'base64'),
    });
    await expect(page.getByText('وُجدت 1 قطعة في 1 صفحة.')).toBeVisible({ timeout: 30_000 });
    // A canvas PNG declares no density: the A4 width is assumed, and said so.
    await expect(page.getByRole('heading', { name: 'عرض صفحة المسح' })).toBeVisible();
    await expect(page.getByText(/مقاس مفترض/).first()).toBeVisible();

    await page.getByRole('button', { name: 'تعديل الصناديق في صفحة 1' }).click();
    const dialog = page.getByRole('dialog', { name: 'تعديل صفحة 1' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'إضافة صندوق' }).click();
    await expect(dialog.getByRole('button', { name: 'صندوق 2', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // Tap corner n, then tap its new spot on the page: a 90 × 60 mm box near the top.
    const pageButton = dialog.getByRole('button', { name: /^الصفحة:/ });
    const targets: readonly (readonly [number, number])[] = [
      [20, 20],
      [110, 20],
      [110, 80],
      [20, 80],
    ];
    for (const [i, [x, y]] of targets.entries()) {
      await dialog.getByRole('button', { name: `الزاوية ${String(i + 1)} من الصندوق 2` }).click();
      const box = await pageButton.boundingBox();
      if (!box) throw new Error('page not laid out');
      await pageButton.click({
        position: { x: (x / MM.width) * box.width, y: (y / MM.height) * box.height },
      });
    }
    // The step buttons nudge the chosen corner; one step right and back leaves it in place.
    await dialog.getByRole('button', { name: 'تحريك لليمين' }).click();
    await dialog.getByRole('button', { name: 'تحريك لليسار' }).click();
    await shot(page, 'p1', 'scan-editor');
    await dialog.getByRole('button', { name: 'تطبيق' }).click();

    await expect(page.getByText('وُجدت 2 قطعة في 1 صفحة.')).toBeVisible({ timeout: 30_000 });
    const manual = page.locator('li', { hasText: 'صندوق يدوي' });
    await expect(manual).toHaveCount(1);
    // Cut exactly as drawn (no snap), within the precision of a tap on a phone-sized page.
    const size = await manual.getByText(/مم/).first().innerText();
    const [w, h] = (size.match(/[\d.]+/g) ?? []).map(Number);
    expect(Math.abs((w ?? 0) - 90)).toBeLessThan(1.5);
    expect(Math.abs((h ?? 0) - 60)).toBeLessThan(1.5);
    // The detected card is still snapped to the standard size (whole pixels at 150 dpi).
    await expect(
      page.locator('li', { hasText: 'البطاقة الموحدة' }).getByText(/85\.[56] × 54\.0 مم/),
    ).toBeVisible();
  });
});

/** A `wMM` × `hMM` scan at `dpi` with one unified card in the middle, as PNG bytes. */
async function cropScan(page: Page, wMM: number, hMM: number, dpi: number): Promise<Uint8Array> {
  const base64 = await page.evaluate(
    async ({ wMM, hMM, dpi }) => {
      const p = dpi / 25.4;
      const canvas = new OffscreenCanvas(Math.round(wMM * p), Math.round(hMM * p));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2d context unavailable');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#8f1c4f';
      ctx.fillRect(((wMM - 85.6) / 2) * p, ((hMM - 53.98) / 2) * p, 85.6 * p, 53.98 * p);
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
      let binary = '';
      for (const b of bytes) binary += String.fromCharCode(b);
      return btoa(binary);
    },
    { wMM, hMM, dpi },
  );
  return new Uint8Array(Buffer.from(base64, 'base64'));
}

test.describe('@p1 SCAN-2 scale state', () => {
  test('a cropped scan that declares its density is measured by it, not by A4', async ({
    page,
  }) => {
    await openApp(page, '/');
    const png = setPngDpi(await cropScan(page, 120, 80, 300), 300);
    await page.getByRole('link', { name: /ملف ممسوح ضوئياً/ }).click();
    await page.getByLabel('اختيار ملف PDF أو صور').setInputFiles({
      name: 'crop.png',
      mimeType: 'image/png',
      buffer: Buffer.from(png),
    });
    await expect(page.getByText('وُجدت 1 قطعة في 1 صفحة.')).toBeVisible({ timeout: 30_000 });
    // Taken as A4 width, this card would measure about 150 mm and match no card size.
    await expect(page.locator('li', { hasText: 'البطاقة الموحدة' })).toHaveCount(1);
    await expect(page.getByText('300 نقطة/إنش', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'عرض صفحة المسح' })).toHaveCount(0);
    await expect(page.getByText(/مقاس مفترض/)).toHaveCount(0);
  });
});
