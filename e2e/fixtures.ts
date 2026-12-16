import { expect, test as base } from '@playwright/test';
import type { Download, Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';

export interface SeedCard {
  readonly kind: 'unified' | 'housing';
  readonly front: string | null;
  readonly back: string | null;
}

interface TestHook {
  seedCards(input: { name: string; mode: string; cards: readonly SeedCard[] }): Promise<string>;
}

/** Fails the test on any request that leaves the app's own origin (SPEC N1). */
export const test = base.extend<{ foreignRequests: string[] }>({
  foreignRequests: [
    async ({ page, baseURL }, use) => {
      const origin = new URL(baseURL ?? 'http://localhost').origin;
      const foreign: string[] = [];
      page.on('request', (request) => {
        const url = request.url();
        // Installed Chrome loads its built-in PDF viewer for the print frame.
        // These browser-local resources never go over the network.
        if (
          url.startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/') ||
          url.startsWith('chrome://resources/')
        )
          return;
        if (!url.startsWith(origin) && !url.startsWith('blob:') && !url.startsWith('data:')) {
          foreign.push(url);
        }
      });
      await use(foreign);
      expect(foreign, 'requests outside the app origin').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** Opens the app at `hash`; onboarding is marked done first unless `onboarded: false`. */
export async function openApp(
  page: Page,
  hash = '/',
  { onboarded = true }: { onboarded?: boolean } = {},
): Promise<void> {
  await page.goto(`./#${hash}`);
  await page.waitForFunction(() => '__tibaeatiTest' in window);
  // The first visit shows the offline install screen until the service worker has precached.
  await page.waitForFunction(() => document.querySelector('[data-installing]') === null, null, {
    timeout: 20_000,
  });
  if (!onboarded) return;
  await page.evaluate(() =>
    (
      window as unknown as {
        __tibaeatiTest: {
          storage: () => {
            settings: {
              update: (
                f: (s: Record<string, unknown>) => Record<string, unknown>,
              ) => Promise<unknown>;
            };
          };
        };
      }
    ).__tibaeatiTest
      .storage()
      .settings.update((s) => ({ ...s, onboardingCompleted: true })),
  );
  await page.waitForFunction(
    () =>
      document.querySelector('[data-onboarding]') === null &&
      document.querySelector('#root > *') !== null,
  );
}

export async function seedCards(
  page: Page,
  input: { name: string; mode: string; cards: readonly SeedCard[] },
): Promise<string> {
  return page.evaluate(
    (arg) => (window as unknown as { __tibaeatiTest: TestHook }).__tibaeatiTest.seedCards(arg),
    input,
  );
}

export async function readDownloadedPdf(download: Download) {
  const path = await download.path();
  const { readFile } = await import('node:fs/promises');
  const pdf = await PDFDocument.load(await readFile(path));
  return pdf.getPages().map((p) => p.getSize());
}

/** Screenshot matrix entry: e2e/__screens__/<slice>/<name>-<project>.png (gitignored). */
export async function shot(page: Page, slice: string, name: string): Promise<void> {
  const project = test.info().project.name;
  await page.screenshot({
    path: `e2e/__screens__/${slice}/${name}-${project}.png`,
  });
}

/** A synthetic image file for `setInputFiles`, drawn in the page (no binary fixtures in git). */
export async function imageFile(
  page: Page,
  color: string,
  width = 1200,
  height = 760,
): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
  const base64 = await page.evaluate(
    async ([c, w, h]) => {
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2d context unavailable');
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#fff';
      ctx.fillRect(w * 0.1, h * 0.1, w * 0.2, h * 0.2);
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (const b of bytes) binary += String.fromCharCode(b);
      return btoa(binary);
    },
    [color, width, height] as const,
  );
  return {
    name: `${color.replace('#', '')}.png`,
    mimeType: 'image/png',
    buffer: Buffer.from(base64, 'base64'),
  };
}

export async function projectCount(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const hook = (
      window as unknown as {
        __tibaeatiTest: {
          storage: () => { projects: { list: () => Promise<{ projects: unknown[] }> } };
        };
      }
    ).__tibaeatiTest;
    return (await hook.storage().projects.list()).projects.length;
  });
}
