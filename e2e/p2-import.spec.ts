import { PDFDocument, rgb } from 'pdf-lib';
import { setPngDpi } from '../src/lib/dpi';
import { expect, imageFile, openApp, test } from './fixtures';

const CARD_PT = [(85.6 / 25.4) * 72, (53.98 / 25.4) * 72] as const;

interface Hook {
  storage: () => {
    projects: {
      /** Undefined until the first autosave lands. */
      get: (
        id: string,
      ) => Promise<
        { cards: { frontImageFileName?: string; backImageFileName?: string }[] } | undefined
      >;
    };
    blobs: { get: (name: string) => Promise<Blob | undefined> };
  };
}

test.describe('@p2 IMP-2', () => {
  test('a PDF page is stored as JPEG when photographic, PNG when flat, dpi written', async ({
    page,
  }) => {
    await openApp(page, '/mode/unifiedOnly');
    // Page 1: a 300 dpi noisy "photo" of a card. Page 2: flat vector art (rendered at 600 dpi).
    const photo = await page.evaluate(async () => {
      const canvas = new OffscreenCanvas(1011, 638);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2d context unavailable');
      const img = ctx.createImageData(canvas.width, canvas.height);
      let seed = 11;
      for (let i = 0; i < img.data.length; i += 4) {
        seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
        // Independent noise per channel, like a real sensor.
        const x = (i / 4) % canvas.width;
        img.data.set(
          [120 + (seed % 23), 90 + (x % 60) + ((seed >> 5) % 23), 160 - ((seed >> 10) % 23), 255],
          i,
        );
      }
      ctx.putImageData(img, 0, 0);
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
      let binary = '';
      for (const b of bytes) binary += String.fromCharCode(b);
      return btoa(binary);
    });
    const [w, h] = CARD_PT;
    const photoPdf = await PDFDocument.create();
    photoPdf.addPage([w, h]).drawImage(await photoPdf.embedPng(Buffer.from(photo, 'base64')), {
      x: 0,
      y: 0,
      width: w,
      height: h,
    });
    const flatPdf = await PDFDocument.create();
    const flat = flatPdf.addPage([w, h]);
    flat.drawRectangle({ x: 0, y: 0, width: w, height: h, color: rgb(0.11, 0.31, 0.56) });
    flat.drawRectangle({ x: 20, y: 20, width: 60, height: 40, color: rgb(1, 1, 1) });

    const sides = page.locator('article input[type=file]:not([capture])');
    await sides.nth(0).setInputFiles({
      name: 'photo.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(await photoPdf.save()),
    });
    await expect(page).toHaveURL(/#\/project\//, { timeout: 15_000 });
    await sides.nth(1).setInputFiles({
      name: 'flat.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(await flatPdf.save()),
    });
    const projectId = /#\/project\/([^/?]+)/.exec(page.url())?.[1] ?? '';
    const stored = async () =>
      page.evaluate(async (pid) => {
        const store = (window as unknown as { __tibaeatiTest: Hook }).__tibaeatiTest.storage();
        const names = ((await store.projects.get(pid))?.cards ?? []).flatMap((c) =>
          [c.frontImageFileName, c.backImageFileName].filter((n): n is string => !!n),
        );
        return Promise.all(
          names.map(async (name) => {
            const bytes = new Uint8Array(
              (await (await store.blobs.get(name))?.arrayBuffer()) ?? new ArrayBuffer(0),
            );
            // JFIF density (APP0 right after SOI) or PNG pHYs (pixels per metre).
            const jfif = bytes[13] === 1 ? (bytes[14] ?? 0) * 256 + (bytes[15] ?? 0) : 0;
            let phys = 0;
            for (let i = 8; i + 12 < bytes.length && i < 4096; i += 1) {
              if (String.fromCharCode(...bytes.subarray(i, i + 4)) === 'pHYs') {
                const ppm = new DataView(bytes.buffer).getUint32(i + 4);
                phys = Math.round(ppm * 0.0254);
                break;
              }
            }
            return { ext: name.split('.').pop(), dpi: jfif || phys };
          }),
        );
      }, projectId);
    await expect.poll(async () => (await stored()).length, { timeout: 15_000 }).toBe(2);
    const files = await stored();
    expect(files).toContainEqual({ ext: 'jpg', dpi: 300 });
    expect(files).toContainEqual({ ext: 'png', dpi: 600 });
  });
});

test.describe('@p2 EDIT-CROP', () => {
  test('a scan of the glass with one card offers to crop to it; yes cuts it out', async ({
    page,
  }) => {
    await openApp(page, '/mode/unifiedOnly');
    // A4 at 150 dpi, one unified card slightly tilted on the lid.
    const base64 = await page.evaluate(async () => {
      const p = 150 / 25.4;
      const canvas = new OffscreenCanvas(Math.round(210 * p), Math.round(297 * p));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2d context unavailable');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.translate(100 * p, 120 * p);
      ctx.rotate(0.05);
      ctx.fillStyle = '#1c4f8f';
      ctx.fillRect((-85.6 / 2) * p, (-53.98 / 2) * p, 85.6 * p, 53.98 * p);
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
      let binary = '';
      for (const b of bytes) binary += String.fromCharCode(b);
      return btoa(binary);
    });
    const png = setPngDpi(new Uint8Array(Buffer.from(base64, 'base64')), 150);
    await page
      .locator('article input[type=file]:not([capture])')
      .first()
      .setInputFiles({ name: 'glass.png', mimeType: 'image/png', buffer: Buffer.from(png) });
    const dialog = page.getByRole('dialog', { name: 'قصّ الصورة إلى البطاقة؟' });
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    await expect(dialog.getByRole('img', { name: 'البطاقة بعد القص' })).toBeVisible();
    // The offer can arrive before the first autosave gives the draft its project URL.
    await expect(page).toHaveURL(/#\/project\//);
    const projectId = /#\/project\/([^/?]+)/.exec(page.url())?.[1] ?? '';
    const frontSize = () =>
      page.evaluate(async (pid) => {
        const store = (window as unknown as { __tibaeatiTest: Hook }).__tibaeatiTest.storage();
        const name = (await store.projects.get(pid))?.cards[0]?.frontImageFileName;
        const blob = name ? await store.blobs.get(name) : undefined;
        if (!blob) return [0, 0];
        const bitmap = await createImageBitmap(blob);
        return [bitmap.width, bitmap.height];
      }, projectId);
    await dialog.getByRole('button', { name: 'قصّ إلى البطاقة' }).click();
    await expect(dialog).toBeHidden();
    // Snapped to the unified size at 150 dpi: 506 × 319 px, give or take a pixel.
    await expect
      .poll(
        async () => {
          const [w = 0, h = 0] = await frontSize();
          return Math.abs(w - 506) <= 1 && Math.abs(h - 319) <= 1;
        },
        { timeout: 15_000 },
      )
      .toBe(true);
  });
});

test.describe('@p2 ENH-2', () => {
  test('each step is a toggle; the black-and-white preset keeps a grey copy', async ({ page }) => {
    await openApp(page, '/mode/unifiedOnly');
    const first = page.locator('article').first();
    await first
      .locator('input[type=file]:not([capture])')
      .setInputFiles(await imageFile(page, '#1c898f'));
    await expect(first.getByText('جاهزة')).toBeVisible();
    await expect(page).toHaveURL(/#\/project\//);
    const projectId = /#\/project\/([^/?]+)/.exec(page.url())?.[1] ?? '';
    await first.getByRole('button', { name: 'تعديل' }).click();
    await page.getByRole('button', { name: 'تحسين', exact: true }).click();
    const keep = page.getByRole('button', { name: 'احتفظ بالمحسّنة' });
    await expect(keep).toBeEnabled();
    await expect(page.getByRole('switch', { name: 'تصحيح المستويات' })).toBeChecked();
    // A flat synthetic card is already sharp and clean: those steps start off.
    await expect(page.getByRole('switch', { name: 'زيادة الحدة' })).not.toBeChecked();
    await expect(page.getByRole('switch', { name: 'تقليل التشويش' })).not.toBeChecked();
    await page.getByRole('radio', { name: 'نسخة أبيض وأسود' }).check();
    await expect(keep).toBeEnabled();
    await keep.click();
    await expect(keep).toBeHidden();
    const centre = () =>
      page.evaluate(async (pid) => {
        const store = (window as unknown as { __tibaeatiTest: Hook }).__tibaeatiTest.storage();
        const name = (await store.projects.get(pid))?.cards[0]?.frontImageFileName;
        const blob = name ? await store.blobs.get(name) : undefined;
        if (!blob) return [];
        const bitmap = await createImageBitmap(blob);
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) return [];
        ctx.drawImage(bitmap, 0, 0);
        return Array.from(ctx.getImageData(bitmap.width / 2, bitmap.height / 2, 1, 1).data);
      }, projectId);
    await expect
      .poll(async () => {
        const [r = 0, g = 255, b = 0] = await centre();
        return Math.max(Math.abs(r - g), Math.abs(g - b)) <= 2;
      })
      .toBe(true);
  });
});
