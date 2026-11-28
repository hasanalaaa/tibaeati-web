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

export async function openApp(page: Page, hash = '/'): Promise<void> {
  await page.goto(`./#${hash}`);
  await page.waitForFunction(() => '__tibaeatiTest' in window);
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
    fullPage: true,
  });
}
