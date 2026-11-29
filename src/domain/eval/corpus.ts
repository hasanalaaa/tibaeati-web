import { STANDARD_SIZES } from '../scan/cards';
import type { Point } from '../geometry';
import { quadIoU } from './match';
import type { Quad } from './match';
import { seededRandom } from './rng';

/**
 * F1 synthetic corpus: fixed seeds, so every run renders the same pages. A regression guard for
 * card extraction, never proof of real-world accuracy (that needs the owner's labelled scans).
 */
export const PAGE_MM = { width: 210, height: 297 } as const;

export type CardStyle = 'plain' | 'whiteOnWhite' | 'hologram' | 'laminate';
export type PageKind = 'cards' | 'blank' | 'text' | 'clutter';

export interface SyntheticCard {
  /** Centre on the page, mm. */
  readonly cx: number;
  readonly cy: number;
  readonly angleDeg: number;
  readonly size: 'unified' | 'housing';
  readonly style: CardStyle;
}

export interface SyntheticCase {
  readonly id: string;
  readonly seed: number;
  readonly kind: PageKind;
  readonly dpi: number;
  /** JPEG quality 0..1; undefined writes a lossless PNG. */
  readonly jpegQuality: number | undefined;
  /** Gaussian-ish noise amplitude in 0..255 levels. */
  readonly noise: number;
  /** Light falloff towards the far corner, 0 (even) .. 1 (black). */
  readonly lightFalloff: number;
  readonly dust: number;
  /** A dark strip along one edge, like an open scanner lid. */
  readonly pageEdge: boolean;
  readonly cards: readonly SyntheticCard[];
}

interface Variant {
  readonly id: string;
  readonly kind?: PageKind;
  readonly count?: number;
  readonly maxAngle?: number;
  readonly style?: CardStyle;
  readonly dpi?: number;
  readonly jpegQuality?: number;
  readonly noise?: number;
  readonly lightFalloff?: number;
  readonly dust?: number;
  readonly pageEdge?: boolean;
  readonly touching?: boolean;
}

const VARIANTS: readonly Variant[] = [
  { id: 'plain-straight', count: 4, maxAngle: 0 },
  { id: 'plain-rotated', count: 4, maxAngle: 15 },
  { id: 'plain-many', count: 8, maxAngle: 4 },
  { id: 'white-on-white', count: 3, maxAngle: 6, style: 'whiteOnWhite' },
  { id: 'hologram', count: 3, maxAngle: 6, style: 'hologram' },
  { id: 'laminate-overhang', count: 3, maxAngle: 6, style: 'laminate' },
  { id: 'jpeg-q60', count: 4, maxAngle: 8, jpegQuality: 0.6 },
  { id: 'jpeg-q80', count: 4, maxAngle: 8, jpegQuality: 0.8 },
  { id: 'jpeg-q95', count: 4, maxAngle: 8, jpegQuality: 0.95 },
  { id: 'noise-light', count: 4, maxAngle: 8, noise: 8 },
  { id: 'noise-heavy', count: 4, maxAngle: 8, noise: 18 },
  { id: 'uneven-light-mild', count: 4, maxAngle: 8, lightFalloff: 0.15 },
  { id: 'uneven-light-heavy', count: 4, maxAngle: 8, lightFalloff: 0.34 },
  { id: 'dust', count: 4, maxAngle: 8, dust: 60 },
  { id: 'page-edge', count: 4, maxAngle: 8, pageEdge: true },
  { id: 'touching', touching: true },
  { id: 'low-dpi-150', count: 4, maxAngle: 8, dpi: 150 },
  {
    id: 'mixed-worst',
    count: 4,
    maxAngle: 15,
    jpegQuality: 0.7,
    noise: 10,
    lightFalloff: 0.2,
    dust: 30,
  },
  { id: 'negative-blank', kind: 'blank' },
  { id: 'negative-text', kind: 'text' },
  { id: 'negative-clutter', kind: 'clutter' },
];

/** 2 × 4 grid of cells; a straight housing card fits any cell with a 10 mm gap. */
const CELLS = Array.from({ length: 8 }, (_, i) => ({
  cx: 55 + (i % 2) * 100,
  cy: 42 + Math.floor(i / 2) * 71,
}));
/** Up to four cards go on alternate cells so that turned cards have room. */
const SPREAD = [0, 3, 4, 7];
/** Cards never touch unless a case asks for it: touching is its own case. */
export const MIN_GAP_MM = 4;
const EDGE_STRIP_MM = 9;

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Shortest distance between two quads in mm; 0 when they overlap. */
export function quadGapMM(a: Quad, b: Quad): number {
  if (quadIoU(a, b) > 0) return 0;
  let best = Number.POSITIVE_INFINITY;
  for (const [from, to] of [
    [a, b],
    [b, a],
  ] as const) {
    from.forEach((p) => {
      to.forEach((q, i) => {
        best = Math.min(best, distanceToSegment(p, q, to[(i + 1) % 4] ?? q));
      });
    });
  }
  return best;
}

function insidePage(q: Quad, left: number): boolean {
  const m = 5;
  return q.every(
    (p) => p.x > left + m && p.x < PAGE_MM.width - m && p.y > m && p.y < PAGE_MM.height - m,
  );
}

function cardsFor(v: Variant, rand: () => number): SyntheticCard[] {
  const style = v.style ?? 'plain';
  if (v.touching) {
    // Two unified cards sharing a long edge, plus one housing card on its own.
    const h = STANDARD_SIZES[0]?.heightMM ?? 53.98;
    return [
      { cx: 70, cy: 80, angleDeg: 0, size: 'unified', style },
      { cx: 70, cy: 80 + h, angleDeg: 0, size: 'unified', style },
      { cx: 150, cy: 220, angleDeg: 3, size: 'housing', style },
    ];
  }
  const count = v.count ?? 0;
  const maxAngle = v.maxAngle ?? 0;
  const left = v.pageEdge ? EDGE_STRIP_MM : 0;
  const cells = count <= SPREAD.length ? SPREAD.map((i) => CELLS[i]) : CELLS;
  const placed: SyntheticCard[] = [];
  cells.slice(0, count).forEach((cell, i) => {
    if (!cell) return;
    const size = i % 3 === 2 ? 'housing' : 'unified';
    const fits = (card: SyntheticCard) => {
      const q = cardQuad(card);
      return insidePage(q, left) && placed.every((o) => quadGapMM(q, cardQuad(o)) >= MIN_GAP_MM);
    };
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const card: SyntheticCard = {
        cx: cell.cx + (left > 0 ? left / 2 : 0) + (rand() - 0.5) * 6,
        cy: cell.cy + (rand() - 0.5) * 6,
        angleDeg: (rand() * 2 - 1) * maxAngle,
        size,
        style,
      };
      if (fits(card)) {
        placed.push(card);
        return;
      }
    }
    // Straight in the cell centre always fits; keeps the page count stable.
    placed.push({ cx: cell.cx + left / 2, cy: cell.cy, angleDeg: 0, size, style });
  });
  return placed;
}

export function syntheticCorpus(): SyntheticCase[] {
  return VARIANTS.map((v, index) => {
    const seed = 1_000 + index;
    const rand = seededRandom(seed);
    return {
      id: v.id,
      seed,
      kind: v.kind ?? 'cards',
      dpi: v.dpi ?? 300,
      jpegQuality: v.jpegQuality,
      noise: v.noise ?? 0,
      lightFalloff: v.lightFalloff ?? 0,
      dust: v.dust ?? 0,
      pageEdge: v.pageEdge ?? false,
      cards: v.kind === undefined || v.kind === 'cards' ? cardsFor(v, rand) : [],
    };
  });
}

/** The card's corners in mm (clockwise from top-left before rotation). */
export function cardQuad(card: SyntheticCard): Quad {
  const size = STANDARD_SIZES.find((s) => s.id === card.size) ?? STANDARD_SIZES[0];
  const w = (size?.widthMM ?? 85.6) / 2;
  const h = (size?.heightMM ?? 53.98) / 2;
  const a = (card.angleDeg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const at = (x: number, y: number) => ({
    x: card.cx + x * cos - y * sin,
    y: card.cy + x * sin + y * cos,
  });
  return [at(-w, -h), at(w, -h), at(w, h), at(-w, h)];
}
