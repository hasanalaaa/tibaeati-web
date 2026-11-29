import type { ProjectMode } from '@/domain/modes';
import { pairBacks, type RotatedRect } from '@/domain/scan/cards';
import type { CardKind } from '@/domain/templates';

/** How fronts and backs were scanned: alone, or a fronts page followed by its backs page. */
export type Pairing = 'none' | 'sideways' | 'upDown';

export interface PieceInfo {
  readonly key: string;
  readonly page: number;
  /** In millimetres on its page. */
  readonly rect: RotatedRect;
}

export interface PageInfo {
  readonly widthMM: number;
  readonly heightMM: number;
}

export interface Group {
  readonly key: string;
  readonly front: string;
  readonly back?: string;
}

const single = (key: string): Group => ({ key, front: key });

/**
 * Cards from pieces. With pairing, pages go in pairs (fronts, then backs) and each back joins
 * the front at its mirrored spot; leftovers stay single, so no piece is ever dropped.
 */
export function groupPieces(
  pieces: readonly PieceInfo[],
  pages: readonly PageInfo[],
  pairing: Pairing,
): Group[] {
  if (pairing === 'none') return pieces.map((p) => single(p.key));
  const groups: Group[] = [];
  for (let page = 0; page < pages.length; page += 2) {
    const fronts = pieces.filter((p) => p.page === page);
    const backs = pieces.filter((p) => p.page === page + 1);
    const size = pages[page] ?? { widthMM: 0, heightMM: 0 };
    const match = pairBacks(
      fronts.map((f) => f.rect),
      backs.map((b) => b.rect),
      { width: size.widthMM, height: size.heightMM },
      pairing === 'sideways' ? 'x' : 'y',
    );
    const used = new Set<number>();
    fronts.forEach((front, i) => {
      const b = match[i] ?? -1;
      const back = backs[b];
      if (back) {
        used.add(b);
        groups.push({ key: `${front.key}+${back.key}`, front: front.key, back: back.key });
      } else {
        groups.push(single(front.key));
      }
    });
    backs.forEach((back, i) => {
      if (!used.has(i)) groups.push(single(back.key));
    });
  }
  return groups;
}

/** The project mode that prints these card kinds. */
export function modeForKinds(kinds: readonly CardKind[]): ProjectMode {
  const set = new Set(kinds);
  if (set.size === 1 && set.has('unified')) return 'unifiedOnly';
  if (set.size === 1 && set.has('housing')) return 'housingOnly';
  return 'mixed';
}
