import type { PageKind } from './corpus';

export interface PageResult {
  readonly id: string;
  readonly kind: PageKind;
  readonly labels: number;
  readonly detections: number;
  readonly matched: number;
  readonly cornerErrorsMM: readonly number[];
  readonly angleErrorsDeg: readonly number[];
  readonly ms: number;
}

export interface Rate {
  readonly k: number;
  readonly n: number;
  readonly value: number;
  readonly low: number;
  readonly high: number;
}

export interface Spread {
  readonly n: number;
  readonly p50: number;
  readonly p95: number;
}

export interface Summary {
  readonly recall: Rate;
  /** Unmatched detections (duplicates included) on pages that hold cards. */
  readonly falsePiecesOnCardPages: { readonly total: number; readonly pages: number };
  /** Any detection on a blank, text or cluttered page; target 0. */
  readonly falsePiecesOnNegatives: { readonly total: number; readonly pages: number };
  readonly cornerErrorMM: Spread;
  readonly angleErrorDeg: Spread;
  readonly msPerPage: Spread;
}

/** 95 % Wilson score interval for k successes out of n. */
export function wilson(k: number, n: number, z = 1.96): Rate {
  if (n === 0) return { k, n, value: 0, low: 0, high: 1 };
  const p = k / n;
  const d = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return { k, n, value: p, low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

/** Nearest-rank percentile; 0 for an empty list. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length)));
  return sorted[rank - 1] ?? 0;
}

const spread = (values: readonly number[]): Spread => ({
  n: values.length,
  p50: percentile(values, 50),
  p95: percentile(values, 95),
});

export function summarize(results: readonly PageResult[]): Summary {
  const cardPages = results.filter((r) => r.kind === 'cards');
  const negatives = results.filter((r) => r.kind !== 'cards');
  const labels = cardPages.reduce((s, r) => s + r.labels, 0);
  const matched = cardPages.reduce((s, r) => s + r.matched, 0);
  return {
    recall: wilson(matched, labels),
    falsePiecesOnCardPages: {
      total: cardPages.reduce((s, r) => s + (r.detections - r.matched), 0),
      pages: cardPages.length,
    },
    falsePiecesOnNegatives: {
      total: negatives.reduce((s, r) => s + r.detections, 0),
      pages: negatives.length,
    },
    cornerErrorMM: spread(results.flatMap((r) => r.cornerErrorsMM)),
    angleErrorDeg: spread(results.flatMap((r) => r.angleErrorsDeg)),
    msPerPage: spread(results.map((r) => r.ms)),
  };
}

const f = (x: number, digits = 2): string => x.toFixed(digits);
const pct = (x: number): string => `${(x * 100).toFixed(1)} %`;

/** The report a phase gate compares against: every number with its n and interval. */
export function markdownReport(
  title: string,
  split: string,
  summary: Summary,
  results: readonly PageResult[],
): string {
  const s = summary;
  return [
    `# ${title}`,
    '',
    `Split: ${split}. Matching: IoU ≥ 0.9, one-to-one (plan §7).`,
    '',
    '| Metric | Value | n | 95 % interval |',
    '|---|---|---|---|',
    `| Recall | ${pct(s.recall.value)} | ${String(s.recall.n)} cards | ${pct(s.recall.low)} – ${pct(s.recall.high)} |`,
    `| False pieces, card pages | ${String(s.falsePiecesOnCardPages.total)} | ${String(s.falsePiecesOnCardPages.pages)} pages | |`,
    `| False pieces, negative pages | ${String(s.falsePiecesOnNegatives.total)} | ${String(s.falsePiecesOnNegatives.pages)} pages | target 0 |`,
    `| Corner error p50 / p95 | ${f(s.cornerErrorMM.p50)} / ${f(s.cornerErrorMM.p95)} mm | ${String(s.cornerErrorMM.n)} | |`,
    `| Angle error p50 / p95 | ${f(s.angleErrorDeg.p50)} / ${f(s.angleErrorDeg.p95)}° | ${String(s.angleErrorDeg.n)} | |`,
    `| Time per page p50 / p95 | ${f(s.msPerPage.p50, 0)} / ${f(s.msPerPage.p95, 0)} ms | ${String(s.msPerPage.n)} | |`,
    '',
    '| Case | Kind | Labels | Detections | Matched | Worst corner mm |',
    '|---|---|---|---|---|---|',
    ...results.map(
      (r) =>
        `| ${r.id} | ${r.kind} | ${String(r.labels)} | ${String(r.detections)} | ${String(r.matched)} | ${
          r.cornerErrorsMM.length > 0 ? f(Math.max(...r.cornerErrorsMM)) : '–'
        } |`,
    ),
    '',
  ].join('\n');
}
