import { createRequire } from 'node:module';
import type { Page } from '@playwright/test';
import { expect, openApp, seedCards, test } from './fixtures';

const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');

// The app's CSP rightly blocks injected scripts; only this audit lifts it to load axe.
test.use({ bypassCSP: true });

interface AxeViolation {
  id: string;
  impact: string | null;
  nodes: { target: string[] }[];
}

async function audit(page: Page): Promise<string[]> {
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async () => {
    const axe = (
      window as unknown as {
        axe: { run: (ctx: Document, opts: unknown) => Promise<{ violations: AxeViolation[] }> };
      }
    ).axe;
    const result = await axe.run(document, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });
    return result.violations;
  });
  return violations.map(
    (v) => `${v.id} (${v.impact ?? '?'}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
}

/** UX-2: every visible button is at least 44 × 44 CSS px. */
async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('button, [role="switch"]')]
      .filter((el) => el.offsetParent !== null)
      .filter((el) => {
        // A switch inside a label is tapped through the whole label row.
        const r = (el.closest('label') ?? el).getBoundingClientRect();
        return r.width < 43.5 || r.height < 43.5;
      })
      .map((el) => `${el.tagName} "${(el.getAttribute('aria-label') ?? el.textContent).trim()}"`),
  );
}

for (const language of ['ar', 'en'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`@ux axe and 44 px targets on every route (${language}, ${theme})`, async ({
      page,
      browserName,
    }) => {
      test.skip(browserName !== 'chromium', 'axe checks the DOM; one engine is enough');
      test.setTimeout(90_000);
      await page.addInitScript(
        ([lang, look]) => {
          localStorage.setItem('tibaeati.language', lang);
          localStorage.setItem('tibaeati.appearance', look);
        },
        [language, theme] as const,
      );
      await openApp(page, '/');
      const printerId = await page.evaluate(() =>
        (
          window as unknown as {
            __tibaeatiTest: {
              storage: () => { printers: { add: (p: string, n: string) => Promise<string> } };
            };
          }
        ).__tibaeatiTest
          .storage()
          .printers.add('brotherDCPT720DW', ''),
      );
      const projectId = await seedCards(page, {
        name: 'Audit',
        mode: 'unifiedOnly',
        cards: [{ kind: 'unified', front: '#1c898f', back: '#d97706' }],
      });
      const routes = [
        '/',
        '/library',
        '/scanned',
        '/mode/documents',
        '/settings',
        '/printers',
        `/printers/${printerId}/calibration`,
        `/printers/${printerId}/wizard`,
        `/project/${projectId}`,
        `/project/${projectId}/preview`,
        `/project/${projectId}/verify`,
      ];
      const problems: string[] = [];
      for (const route of routes) {
        await openApp(page, route);
        await expect(page.locator('h1').first()).toBeVisible();
        await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
        for (const v of await audit(page)) problems.push(`${route} axe ${v}`);
        for (const s of await smallTargets(page)) problems.push(`${route} small ${s}`);
      }
      expect(problems).toEqual([]);
    });
  }
}

test('@ux Arabic text rasterised for PDFs keeps its marks inside the image', async ({ page }) => {
  await openApp(page, '/');
  const samples = ['إِنَّ الْعِلْمَ نُورٌ', 'بِطَاقَةٌ مُوَحَّدَةٌ ١٢٣', 'Tibaeati gjpqy ÉÅ', 'ـــٰٓـــ'];
  for (const text of samples) {
    const touches = await page.evaluate(
      ([t]) =>
        (
          window as unknown as {
            __tibaeatiTest: {
              render: { textTouchesEdge: (text: string, size: number) => Promise<boolean> };
            };
          }
        ).__tibaeatiTest.render.textTouchesEdge(t, 14),
      [text] as const,
    );
    expect(touches, text).toBe(false);
  }
});
