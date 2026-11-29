import { PDFDocument, rgb } from 'pdf-lib';
import { expect, openApp, test } from './fixtures';

const CARD_PT = [(85.6 / 25.4) * 72, (53.98 / 25.4) * 72] as const;

interface Hook {
  storage: () => {
    projects: {
      get: (id: string) => Promise<{
        cards: { frontImageFileName?: string; backImageFileName?: string }[];
      }>;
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
        const names = (await store.projects.get(pid)).cards.flatMap((c) =>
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
