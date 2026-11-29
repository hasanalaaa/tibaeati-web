import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { expect, openApp, projectCount, shot, test } from './fixtures';

interface Placed {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly deg: number;
  readonly color: string;
}

const DPI = 200;

/** An A4 flatbed scan (white lid) with cards drawn at their real size, as a PNG. */
async function scanPng(page: Page, cards: readonly Placed[]): Promise<Buffer> {
  const base64 = await page.evaluate(
    async ({ cards, dpi }) => {
      const p = dpi / 25.4;
      const canvas = new OffscreenCanvas(Math.round(210 * p), Math.round(297 * p));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2d context unavailable');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      for (const c of cards) {
        ctx.save();
        ctx.translate(c.x * p, c.y * p);
        ctx.rotate((c.deg * Math.PI) / 180);
        ctx.fillStyle = c.color;
        ctx.fillRect((-c.w / 2) * p, (-c.h / 2) * p, c.w * p, c.h * p);
        ctx.fillStyle = '#fff';
        ctx.fillRect((-c.w / 2 + 5) * p, (-c.h / 2 + 5) * p, 20 * p, 25 * p);
        ctx.restore();
      }
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (const b of bytes) binary += String.fromCharCode(b);
      return btoa(binary);
    },
    { cards, dpi: DPI },
  );
  return Buffer.from(base64, 'base64');
}

const fronts: Placed[] = [
  { x: 55, y: 45, w: 85.6, h: 53.98, deg: 2, color: '#1c4f8f' },
  { x: 155, y: 45, w: 85.6, h: 53.98, deg: -1.5, color: '#8f1c4f' },
  { x: 60, y: 200, w: 90, h: 60, deg: 0, color: '#1c8f4f' },
];
// Turned over sideways: each back sits at the mirrored x.
const backs = fronts.map((c) => ({ ...c, x: 210 - c.x, deg: -c.deg, color: '#555555' }));

async function scannedPdf(page: Page): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  for (const cards of [fronts, backs]) {
    const a4 = pdf.addPage([595.28, 841.89]);
    const image = await pdf.embedPng(await scanPng(page, cards));
    a4.drawImage(image, { x: 0, y: 0, width: 595.28, height: 841.89 });
  }
  return Buffer.from(await pdf.save());
}

const pngInfo = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let ppm = 0;
  for (let at = 8; at < bytes.length; at += 12 + view.getUint32(at)) {
    if (String.fromCharCode(...bytes.subarray(at + 4, at + 8)) === 'pHYs') {
      ppm = view.getUint32(at + 8);
    }
  }
  return { width: view.getUint32(16), height: view.getUint32(20), dpi: Math.round(ppm * 0.0254) };
};

test.describe('@s11 scanned file: many cards in, one file per card out', () => {
  test('finds, pairs and cuts every card at the scan resolution', async ({ page }, info) => {
    await openApp(page, '/');
    await page.getByRole('link', { name: /ملف ممسوح ضوئياً/ }).click();
    await expect(page.getByRole('heading', { name: 'ملف ممسوح ضوئياً', level: 1 })).toBeVisible();

    await page.getByLabel('اختيار ملف PDF أو صور').setInputFiles({
      name: 'scan.pdf',
      mimeType: 'application/pdf',
      buffer: await scannedPdf(page),
    });
    await expect(page.getByText('وُجدت 6 قطعة في 2 صفحة.')).toBeVisible({ timeout: 30_000 });
    // Two pages default to fronts-then-backs pairing: three cards with two sides each.
    await expect(page.getByRole('heading', { name: /^بطاقة \d$/, level: 3 })).toHaveCount(3);
    await expect(page.locator('li', { hasText: 'البطاقة الموحدة' })).toHaveCount(2);
    await expect(page.locator('li', { hasText: 'بطاقة السكن' })).toHaveCount(1);
    await expect(page.getByAltText('الظهر')).toHaveCount(3);
    await expect(page.getByText('200 نقطة/إنش').first()).toBeVisible();
    await expect(page.getByText('85.6 × 54.0 مم').first()).toBeVisible();
    await shot(page, 's11', 'scanned-results');
    await page.getByRole('heading', { name: 'بطاقة 1', level: 3 }).scrollIntoViewIfNeeded();
    await shot(page, 's11', 'scanned-cards');

    await page.getByRole('radio', { name: /كل قطعة وحدها/ }).check();
    await expect(page.getByRole('heading', { name: /^بطاقة \d$/, level: 3 })).toHaveCount(6);
    await page.getByRole('radio', { name: /قلبتها يميناً ويساراً/ }).check();

    if (info.project.name === 'chromium') {
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: 'حفظ الكل (3)' }).click();
      const file = await download;
      const zip = unzipSync(new Uint8Array(readFileSync(await file.path())));
      const names = Object.keys(zip).sort();
      expect(names).toEqual([
        'card-01-back.png',
        'card-01-front.png',
        'card-02-back.png',
        'card-02-front.png',
        'card-03-back.png',
        'card-03-front.png',
      ]);
      const front = pngInfo(zip['card-01-front.png'] ?? new Uint8Array());
      expect(front.dpi).toBe(DPI);
      // A standard card is cut at exactly 85.6 × 53.98 mm: 674 × 425 px at 200 dpi.
      expect(front).toMatchObject({ width: 674, height: 425 });
    }

    await page.getByRole('button', { name: 'إنشاء مشروع طباعة منها' }).click();
    await expect(page).toHaveURL(/#\/project\//, { timeout: 15_000 });
    await expect.poll(() => projectCount(page)).toBe(1);
  });

  test('card pickers take a scanned PDF and use its page as the image', async ({ page }) => {
    await openApp(page, '/mode/unifiedOnly');
    const pdf = await PDFDocument.create();
    const a4 = pdf.addPage([595.28, 841.89]);
    a4.drawImage(await pdf.embedPng(await scanPng(page, fronts.slice(0, 1))), {
      x: 0,
      y: 0,
      width: 595.28,
      height: 841.89,
    });
    const first = page.locator('article').first();
    await first.locator('input[type=file]:not([capture])').setInputFiles({
      name: 'front.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(await pdf.save()),
    });
    await expect(first.getByText('جاهزة')).toBeVisible({ timeout: 15_000 });
  });
});
