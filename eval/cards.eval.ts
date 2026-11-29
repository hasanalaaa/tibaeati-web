import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { CARDS_ENGINE } from '../src/domain/scan/cards';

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
  cornerErrorMM: { p95: number };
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
 * cards@2 on the synthetic split (docs/roadmap/eval-baseline.md): 72/72 in both browsers, corner
 * error p95 ≈ 0.6 mm (cards@1: 65/72, 2.3 mm). A change that matches fewer cards, finds anything
 * on a negative page or loosens the corners past the ceiling fails.
 */
const SYNTHETIC_FLOOR = 72;
const CORNER_P95_CEILING_MM = 1;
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
    ([s, b, r, e]) => window.__tibaeatiTest.eval.report(`Card extraction ${e} — ${s} (${b})`, s, r),
    [split, browser, results, CARDS_ENGINE] as const,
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
  expect(summary.cornerErrorMM.p95).toBeLessThanOrEqual(CORNER_P95_CEILING_MM);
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
