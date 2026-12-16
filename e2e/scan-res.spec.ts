import { readFileSync } from 'node:fs';
import { Zlib, unzipSync } from 'fflate';
import {
  PDFDocument,
  PDFName,
  concatTransformationMatrix,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
} from 'pdf-lib';
import { writeTestPng } from '../src/services/image/testPng';
import type { Page } from '@playwright/test';
import { expect, openApp, test } from './fixtures';

/**
 * SCAN-RES: an A4 scan above the page-wide decode cap (24 MP, ~498 dpi on A4). A plain PNG keeps
 * its own density for each cut card; a PNG the region reader leaves to the browser says why it
 * comes out lower. Synthetic pages only: a dark ID-1 card with a white inset on a white lid.
 */

const MM_PER_INCH = 25.4;

/** Gray rows of an A4 page at `dpi`: a dark ID-1 card with a white inset, top-left at (40, 50) mm. */
function a4Page(dpi: number) {
  const p = dpi / MM_PER_INCH;
  const width = Math.round(210 * p);
  const height = Math.round(297 * p);
  const card = { x0: 40 * p, y0: 50 * p, x1: (40 + 85.6) * p, y1: (50 + 53.98) * p };
  const inset = { x0: 45 * p, y0: 55 * p, x1: 65 * p, y1: 80 * p };
  const row = (y: number) => {
    const line = new Uint8Array(width).fill(255);
    if (y >= card.y0 && y < card.y1) {
      line.fill(60, Math.round(card.x0), Math.round(card.x1));
      if (y >= inset.y0 && y < inset.y1) line.fill(255, Math.round(inset.x0), Math.round(inset.x1));
    }
    return line;
  };
  return { width, height, row };
}

/** Gray rows of an A4 page at `dpi` with a dark ID-1 card centred at (100, 120) mm, turned `deg`. */
function a4TiltedPage(dpi: number, deg: number) {
  const p = dpi / MM_PER_INCH;
  const width = Math.round(210 * p);
  const height = Math.round(297 * p);
  const [cx, cy, hw, hh] = [100 * p, 120 * p, (85.6 / 2) * p, (53.98 / 2) * p];
  const a = (deg * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const row = (y: number) => {
    const line = new Uint8Array(width).fill(255);
    const dy = y + 0.5 - cy;
    // x where the point lies inside the turned rectangle: |u| ≤ hw and |v| ≤ hh.
    let lo = 0;
    let hi = width;
    for (const [k, b, half] of [
      [c, dy * s, hw],
      [-s, dy * c, hh],
    ] as const) {
      // u = (x - cx)·k + b must be within ±half.
      if (Math.abs(k) < 1e-12) {
        if (Math.abs(b) > half) return line;
        continue;
      }
      const e1 = (-half - b) / k + cx;
      const e2 = (half - b) / k + cx;
      lo = Math.max(lo, Math.min(e1, e2));
      hi = Math.min(hi, Math.max(e1, e2));
    }
    if (hi > lo) line.fill(60, Math.max(0, Math.round(lo)), Math.min(width, Math.round(hi)));
    return line;
  };
  return { width, height, row };
}

async function a4Scan(
  dpi: number,
  extraChunks: { type: string; data: Uint8Array }[] = [],
): Promise<Buffer> {
  const blob = writeTestPng({ ...a4Page(dpi), colorType: 0, dpi, extraChunks });
  return Buffer.from(await blob.arrayBuffer());
}

/** The same page as a scanner's PDF: one Flate gray image filling an A4 page. */
async function a4ScanPdf(dpi: number): Promise<Buffer> {
  const { width, height, row } = a4Page(dpi);
  const parts: Uint8Array[] = [];
  const z = new Zlib({ level: 1 }, (chunk) => {
    parts.push(chunk);
  });
  for (let y = 0; y < height; y += 1) z.push(row(y));
  z.push(new Uint8Array(0), true);
  const data = new Uint8Array(parts.reduce((s, c) => s + c.length, 0));
  parts.reduce((at, c) => (data.set(c, at), at + c.length), 0);
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.28, 841.89]);
  const ref = doc.context.register(
    doc.context.stream(data, {
      Type: 'XObject',
      Subtype: 'Image',
      Width: width,
      Height: height,
      BitsPerComponent: 8,
      ColorSpace: 'DeviceGray',
      Filter: 'FlateDecode',
    }),
  );
  const name = page.node.newXObject('Im0', ref);
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(595.28, 0, 0, 841.89, 0, 0),
    drawObject(name),
    popGraphicsState(),
  );
  return Buffer.from(await doc.save());
}

/** Waits for the page result; on failure the report shows what the screen said instead. */
async function expectFound(page: Page, text: string) {
  await expect
    .poll(
      async () =>
        (await page.locator('[role=status], [role=alert]').allInnerTexts()).join(' | ') ||
        '(nothing shown)',
      { timeout: 150_000, intervals: [1_000] },
    )
    .toContain(text);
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
    await expectFound(page, 'وُجدت 1 قطعة في 1 صفحة.');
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

  test('N2: a 1200 dpi card goes into a PDF at 1200 when the user picks 1200', async ({
    page,
  }, info) => {
    // 1.9.3 offered 600 at most and rendered every card at 600 in the PDF.
    await openApp(page, '/scanned');
    await page.getByLabel('اختيار ملف PDF أو صور').setInputFiles({
      name: 'a4-1200.png',
      mimeType: 'image/png',
      buffer: await a4Scan(1200),
    });
    await expectFound(page, 'وُجدت 1 قطعة في 1 صفحة.');
    await page.getByRole('button', { name: 'إنشاء مشروع طباعة منها' }).click();
    await expect(page).toHaveURL(/#\/project\//, { timeout: 30_000 });

    const dpi = page.getByLabel('DPI', { exact: true });
    await expect(dpi.locator('option', { hasText: '1200 DPI' })).toHaveCount(1);
    await dpi.selectOption('1200');
    await expect(page.getByText(/1200 DPI تفيد مع الصور الممسوحة/)).toBeVisible();
    await page.getByRole('button', { name: /توليد/ }).click();
    await expect(page.getByRole('heading', { name: 'المعاينة النهائية', level: 1 })).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByText('1200 DPI').first()).toBeVisible();

    if (info.project.name === 'chromium') {
      const download = page.waitForEvent('download', { timeout: 120_000 });
      await page.getByRole('button', { name: 'حفظ PDF', exact: true }).click();
      const pdf = await PDFDocument.load(readFileSync(await (await download).path()));
      const widths = pdf.context
        .enumerateIndirectObjects()
        .map(([, o]) => (o as { dict?: { get(k: unknown): unknown } }).dict)
        .filter((d) => d !== undefined && String(d.get(PDFName.of('Subtype'))) === '/Image')
        .map((d) => Number(String(d?.get(PDFName.of('Width')))));
      // 85.60 mm at 1200 dpi: the card's own pixels, not resampled down to 600 (2022).
      expect(widths).toContain(4044);
    }
  });

  test('QA review: a 1600 dpi scan cut at 1200 keeps 1200 of real detail (read in bands)', async ({
    page,
  }, info) => {
    // A 120 × 100 mm page at 1600 dpi (47.6 MP, past the 24 MP decode cap). One canvas at step 1
    // does not fit the card, and the old fallback read every second pixel (800 dpi of detail).
    const dpi = 1600;
    const p = dpi / MM_PER_INCH;
    const width = Math.round(120 * p);
    const height = Math.round(100 * p);
    const card = { x0: 15 * p, y0: 20 * p, x1: (15 + 85.6) * p, y1: (20 + 53.98) * p };
    const row = (y: number) => {
      const line = new Uint8Array(width).fill(255);
      if (y >= card.y0 && y < card.y1) line.fill(60, Math.round(card.x0), Math.round(card.x1));
      return line;
    };
    const blob = writeTestPng({ width, height, row, colorType: 0, dpi });
    await openApp(page, '/scanned');
    await page.getByLabel('اختيار ملف PDF أو صور').setInputFiles({
      name: 'scan-1600.png',
      mimeType: 'image/png',
      buffer: Buffer.from(await blob.arrayBuffer()),
    });
    await expectFound(page, 'وُجدت 1 قطعة في 1 صفحة.');
    await expect(page.getByText('1200 نقطة/إنش').first()).toBeVisible();
    if (info.project.name === 'chromium') {
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: /حفظ الكل/ }).click();
      const file = await download;
      const raw = new Uint8Array(readFileSync(await file.path()));
      const png = file.suggestedFilename().endsWith('.zip')
        ? (Object.values(unzipSync(raw))[0] ?? new Uint8Array())
        : raw;
      expect(pngSize(png)).toEqual({ width: 4044, height: 2550, dpi: 1200 });
    }
  });

  test('a card turned 30° on an A4 1200 PNG still comes out at 1200', async ({ page }) => {
    // 1.9.3 capped a tilted card by its bounding box: about 1000 dpi at 30°, 880 at 45°.
    await openApp(page, '/scanned');
    const blob = writeTestPng({ ...a4TiltedPage(1200, 30), colorType: 0, dpi: 1200 });
    await page.getByLabel('اختيار ملف PDF أو صور').setInputFiles({
      name: 'a4-1200-tilted.png',
      mimeType: 'image/png',
      buffer: Buffer.from(await blob.arrayBuffer()),
    });
    await expectFound(page, 'وُجدت 1 قطعة في 1 صفحة.');
    await expect(page.getByText('1200 نقطة/إنش').first()).toBeVisible();
    await expect(page.getByText(/أقل من دقة الملف/)).toHaveCount(0);
  });

  test('a gamma-tagged A4 PNG at 600 dpi is cut lower and says why', async ({ page }) => {
    await openApp(page, '/scanned');
    await page.getByLabel('اختيار ملف PDF أو صور').setInputFiles({
      name: 'a4-600-gamma.png',
      mimeType: 'image/png',
      // Gamma 1/2.0 (not sRGB): the browser applies it, so the region reader steps aside.
      buffer: await a4Scan(600, [{ type: 'gAMA', data: new Uint8Array([0, 0, 0xc3, 0x50]) }]),
    });
    await expectFound(page, 'وُجدت 1 قطعة في 1 صفحة.');
    await expect(page.getByText(/أقل من دقة الملف/).first()).toBeVisible();
    await expect(page.getByText('498 نقطة/إنش').first()).toBeVisible();
  });

  test('a scanner PDF with a 139 MP page image is read, not drawn blank', async ({ page }) => {
    // pdf.js skips images above 50 MP (SEC-2); 1.9.3 found no card on this page.
    await openApp(page, '/scanned');
    await page.getByLabel('اختيار ملف PDF أو صور').setInputFiles({
      name: 'a4-1200.pdf',
      mimeType: 'application/pdf',
      buffer: await a4ScanPdf(1200),
    });
    await expectFound(page, 'وُجدت 1 قطعة في 1 صفحة.');
    await expect(page.getByText('1200 نقطة/إنش').first()).toBeVisible();
  });
});
