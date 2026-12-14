import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { writeTestPng } from '../src/services/image/testPng';
import { expect, openApp, test } from './fixtures';

/**
 * SCAN-RES: an A4 scan above the page-wide decode cap (24 MP, ~498 dpi on A4). A plain PNG keeps
 * its own density for each cut card; a PNG the region reader leaves to the browser says why it
 * comes out lower. Synthetic pages only: a dark ID-1 card with a white inset on a white lid.
 */

const MM_PER_INCH = 25.4;

async function a4Scan(
  dpi: number,
  extraChunks: { type: string; data: Uint8Array }[] = [],
): Promise<Buffer> {
  const p = dpi / MM_PER_INCH;
  const width = Math.round(210 * p);
  const height = Math.round(297 * p);
  // The card: 85.6 × 53.98 mm with its top-left corner at (40, 50) mm.
  const card = { x0: 40 * p, y0: 50 * p, x1: (40 + 85.6) * p, y1: (50 + 53.98) * p };
  const inset = { x0: 45 * p, y0: 55 * p, x1: 65 * p, y1: 80 * p };
  const blob = writeTestPng({
    width,
    height,
    colorType: 0,
    dpi,
    extraChunks,
    row: (y) => {
      const line = new Uint8Array(width).fill(255);
      if (y >= card.y0 && y < card.y1) {
        line.fill(60, Math.round(card.x0), Math.round(card.x1));
        if (y >= inset.y0 && y < inset.y1)
          line.fill(255, Math.round(inset.x0), Math.round(inset.x1));
      }
      return line;
    },
  });
  return Buffer.from(await blob.arrayBuffer());
}

const pngSize = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let ppm = 0;
  for (let at = 8; at < bytes.length; at += 12 + view.getUint32(at)) {
    if (String.fromCharCode(...bytes.subarray(at + 4, at + 8)) === 'pHYs')
      ppm = view.getUint32(at + 8);
  }
  return { width: view.getUint32(16), height: view.getUint32(20), dpi: Math.round(ppm * 0.0254) };
};

test.describe('@scan-res scanned file keeps the scan density', () => {
  test.setTimeout(180_000);

  test('A4 at 1200 dpi PNG: the ID-1 card comes out at 1200 real dpi', async ({ page }, info) => {
    await openApp(page, '/scanned');
    await page.getByLabel('اختيار ملف PDF أو صور').setInputFiles({
      name: 'a4-1200.png',
      mimeType: 'image/png',
      buffer: await a4Scan(1200),
    });
    await expect(page.getByText('وُجدت 1 قطعة في 1 صفحة.')).toBeVisible({ timeout: 150_000 });
    await expect(page.getByText('1200 نقطة/إنش').first()).toBeVisible();
    await expect(page.getByText('85.6 × 54.0 مم').first()).toBeVisible();
    await expect(page.getByText(/أقل من دقة الملف/)).toHaveCount(0);

    if (info.project.name === 'chromium') {
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: /حفظ الكل/ }).click();
      const file = await download;
      const raw = new Uint8Array(readFileSync(await file.path()));
      const png = file.suggestedFilename().endsWith('.zip')
        ? (Object.values(unzipSync(raw))[0] ?? new Uint8Array())
        : raw;
      // 85.60 × 53.98 mm at 1200 dpi, cut at the standard size.
      expect(pngSize(png)).toEqual({ width: 4044, height: 2550, dpi: 1200 });
    }
  });

  test('a gamma-tagged A4 PNG at 600 dpi is cut lower and says why', async ({ page }) => {
    await openApp(page, '/scanned');
    await page.getByLabel('اختيار ملف PDF أو صور').setInputFiles({
      name: 'a4-600-gamma.png',
      mimeType: 'image/png',
      // Gamma 1/2.0 (not sRGB): the browser applies it, so the region reader steps aside.
      buffer: await a4Scan(600, [{ type: 'gAMA', data: new Uint8Array([0, 0, 0xc3, 0x50]) }]),
    });
    await expect(page.getByText('وُجدت 1 قطعة في 1 صفحة.')).toBeVisible({ timeout: 150_000 });
    await expect(page.getByText(/أقل من دقة الملف/).first()).toBeVisible();
    await expect(page.getByText('498 نقطة/إنش').first()).toBeVisible();
  });
});
