import type { GeneratedLayout, LayoutSlot } from '@/domain/layout/types';
import type { CardKind } from '@/domain/templates';

export interface PreviewPageInfo {
  /** Position in the exported file, from 0. Even: a front; odd: its back. */
  readonly index: number;
  readonly sheetIndex: number;
  readonly side: 'front' | 'back';
  readonly slots: readonly LayoutSlot[];
  /** Card kind of the sheet (first front slot); distinguishes sheets in the "both" mode. */
  readonly kind: CardKind | undefined;
}

/**
 * Pages in exactly the order the PDF and PNG exporters write them: every sheet's front followed
 * by its back (`exportProjectPdf`, `exportPagesPng`). A missing back page is an empty page.
 */
export function buildPageSequence(layout: GeneratedLayout): PreviewPageInfo[] {
  return layout.frontPages.flatMap((front, sheetIndex) => {
    const kind = front[0]?.kind;
    return [
      { index: sheetIndex * 2, sheetIndex, side: 'front', slots: front, kind },
      {
        index: sheetIndex * 2 + 1,
        sheetIndex,
        side: 'back',
        slots: layout.backPages[sheetIndex] ?? [],
        kind,
      },
    ] satisfies PreviewPageInfo[];
  });
}

/** 1-based number of the sheet among sheets of the same kind (Swift `sheetNumberWithinKind`). */
export function sheetNumberWithinKind(
  pages: readonly PreviewPageInfo[],
  sheetIndex: number,
): number {
  const kind = pages.find((p) => p.sheetIndex === sheetIndex)?.kind;
  return pages.filter((p) => p.side === 'front' && p.sheetIndex <= sheetIndex && p.kind === kind)
    .length;
}
