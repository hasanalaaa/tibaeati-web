import { describe, expect, it } from 'vitest';
import { cardQuad, MIN_GAP_MM, quadGapMM, syntheticCorpus } from './corpus';
import { angleErrorDeg, cornerErrorMM, matchQuads, quadIoU } from './match';
import type { Quad } from './match';
import { percentile, summarize, wilson } from './metrics';

const square = (x: number, y: number, s: number): Quad => [
  { x, y },
  { x: x + s, y },
  { x: x + s, y: y + s },
  { x, y: y + s },
];

describe('eval matching', () => {
  it('computes IoU of overlapping, nested and disjoint quads', () => {
    expect(quadIoU(square(0, 0, 10), square(0, 0, 10))).toBeCloseTo(1);
    expect(quadIoU(square(0, 0, 10), square(5, 0, 10))).toBeCloseTo(50 / 150);
    expect(quadIoU(square(0, 0, 10), square(20, 0, 10))).toBe(0);
    // Orientation must not matter.
    const reversed = [...square(0, 0, 10)].reverse() as unknown as Quad;
    expect(quadIoU(reversed, square(0, 0, 10))).toBeCloseTo(1);
  });

  it('matches one-to-one at IoU ≥ 0.9 and counts a duplicate as unmatched', () => {
    const labels = [square(0, 0, 50), square(100, 0, 50)];
    const detections = [square(0.5, 0, 50), square(0.4, 0.2, 50), square(100, 0, 50)];
    const matches = matchQuads(labels, detections);
    expect(matches.map((m) => [m.label, m.detection])).toEqual([
      [1, 2],
      [0, 0],
    ]);
  });

  it('measures corner and angle error regardless of corner order', () => {
    const card = { cx: 100, cy: 100, angleDeg: 10, size: 'unified', style: 'plain' } as const;
    const truth = cardQuad(card);
    const shifted = [truth[2], truth[3], truth[0], truth[1]] as const;
    expect(cornerErrorMM(truth, shifted)).toBeCloseTo(0);
    expect(angleErrorDeg(truth, cardQuad({ ...card, angleDeg: 12 }))).toBeCloseTo(2);
    expect(angleErrorDeg(truth, cardQuad({ ...card, angleDeg: 190 }))).toBeCloseTo(0);
  });
});

describe('eval corpus and metrics', () => {
  it('is deterministic, keeps cards inside the page and apart from each other', () => {
    expect(syntheticCorpus()).toEqual(syntheticCorpus());
    for (const c of syntheticCorpus()) {
      const quads = c.cards.map(cardQuad);
      for (const q of quads) {
        for (const p of q) {
          expect(p.x).toBeGreaterThan(0);
          expect(p.x).toBeLessThan(210);
          expect(p.y).toBeGreaterThan(0);
          expect(p.y).toBeLessThan(297);
        }
      }
      if (c.id === 'touching') continue;
      quads.forEach((a, i) => {
        quads.slice(i + 1).forEach((b) => {
          expect(quadGapMM(a, b)).toBeGreaterThanOrEqual(MIN_GAP_MM);
        });
      });
      if (c.pageEdge) for (const q of quads) for (const p of q) expect(p.x).toBeGreaterThan(9);
    }
  });

  it('keeps the rotation it asks for (placement retries rarely fall back to straight)', () => {
    const rotated = syntheticCorpus().find((c) => c.id === 'plain-rotated');
    expect(rotated?.cards.filter((c) => Math.abs(c.angleDeg) > 5).length).toBeGreaterThanOrEqual(2);
  });

  it('reports Wilson intervals and percentiles', () => {
    const r = wilson(58, 60);
    expect(r.low).toBeGreaterThan(0.88);
    expect(r.high).toBeLessThan(1);
    expect(percentile([5, 1, 3, 2, 4], 50)).toBe(3);
    expect(percentile([], 95)).toBe(0);
    const s = summarize([
      {
        id: 'a',
        kind: 'cards',
        labels: 4,
        detections: 5,
        matched: 4,
        cornerErrorsMM: [0.2],
        angleErrorsDeg: [0.1],
        ms: 30,
      },
      {
        id: 'b',
        kind: 'blank',
        labels: 0,
        detections: 1,
        matched: 0,
        cornerErrorsMM: [],
        angleErrorsDeg: [],
        ms: 10,
      },
    ]);
    expect(s.recall.value).toBe(1);
    expect(s.falsePiecesOnCardPages.total).toBe(1);
    expect(s.falsePiecesOnNegatives.total).toBe(1);
  });
});
