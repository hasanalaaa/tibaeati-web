import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * F1 card-extraction evaluation. Synthetic split always; the owner's labelled scans when
 * EVAL_CORPUS points at a folder holding labels.json (as /dev/label downloads it) and the images.
 * Reports go to eval-results/ (gitignored): <split>-<browser>.json and .md.
 */

interface Point {
  x: number;
  y: number;
}
type Quad = [Point, Point, Point, Point];
interface PageResult {
  id: string;
  matched: number;
  labels: number;
}
interface Summary {
  recall: { k: number; n: number };
  falsePiecesOnNegatives: { total: number };
}
interface EvalHook {
  caseIds: () => string[];
  synthetic: (id: string) => Promise<PageResult>;
  labelled: (input: {
    name: string;
    type: string;
    base64: string;
    cards: Quad[];
  }) => Promise<PageResult>;
  report: (
    title: string,
    split: string,
    results: PageResult[],
  ) => { summary: Summary; markdown: string };
}
declare global {
  interface Window {
    __tibaeatiTest: { eval: EvalHook };
  }
}

const OUT = 'eval-results';
/**
 * cards@1 baseline on the synthetic split (docs/roadmap/eval-baseline.md): 65/72 Chromium,
 * 64/72 WebKit. A change that matches fewer cards, or finds anything on a negative page, fails.
 */
const SYNTHETIC_FLOOR = 64;
const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
};

async function ready(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => '__tibaeatiTest' in window);
}

async function writeReport(page: Page, split: string, browser: string, results: PageResult[]) {
  const report = await page.evaluate(
    ([s, b, r]) => window.__tibaeatiTest.eval.report(`Card extraction cards@1 — ${s} (${b})`, s, r),
    [split, browser, results] as const,
  );
  mkdirSync(OUT, { recursive: true });
  const base = join(OUT, `${split}-${browser}`);
  writeFileSync(`${base}.json`, JSON.stringify({ summary: report.summary, results }, null, 2));
  writeFileSync(`${base}.md`, report.markdown);
  console.log(report.markdown);
  return report.summary;
}

test('synthetic split', async ({ page }, info) => {
  await ready(page);
  const ids = await page.evaluate(() => window.__tibaeatiTest.eval.caseIds());
  const results: PageResult[] = [];
  for (const id of ids) {
    results.push(await page.evaluate((x) => window.__tibaeatiTest.eval.synthetic(x), id));
  }
  const summary = await writeReport(page, 'synthetic', info.project.name, results);
  expect(results).toHaveLength(ids.length);
  expect(summary.recall.k).toBeGreaterThanOrEqual(SYNTHETIC_FLOOR);
  expect(summary.falsePiecesOnNegatives.total).toBe(0);
});

test('owner corpus', async ({ page }, info) => {
  const dir = process.env.EVAL_CORPUS;
  test.skip(!dir, 'EVAL_CORPUS not set');
  if (!dir) return;
  const labels = JSON.parse(readFileSync(join(dir, 'labels.json'), 'utf8')) as {
    pages: { file: string; cards: Quad[] }[];
  };
  await ready(page);
  const results: PageResult[] = [];
  for (const p of labels.pages) {
    const type = MIME[extname(p.file).toLowerCase()];
    if (!type) throw new Error(`unsupported file ${p.file}`);
    const input = {
      name: p.file,
      type,
      base64: readFileSync(join(dir, p.file)).toString('base64'),
      cards: p.cards,
    };
    results.push(await page.evaluate((x) => window.__tibaeatiTest.eval.labelled(x), input));
  }
  await writeReport(page, 'owner', info.project.name, results);
});
