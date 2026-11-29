import { MAXIMUM_CARDS_PER_PROJECT } from '@/domain/constants';
import { createCardEntry } from '@/domain/models/cardEntry';
import type { CardEntry } from '@/domain/models/cardEntry';
import type { PrintProject } from '@/domain/models/printProject';
import { modeCardKinds, modePrimaryKind } from '@/domain/modes';
import { CARD_KINDS } from '@/domain/templates';
import type { CardKind } from '@/domain/templates';
import { suggestedPlacement } from './placementMath';
import type { ImageDims } from './placementMath';

export type Side = 'front' | 'back';

/** A stored, probed image ready to be placed on a card. */
export interface ImportedImage extends ImageDims {
  readonly fileName: string;
}

export type BulkTarget =
  /** Page-level import: every empty side in card order, front then back, then new cards. */
  | { readonly order: 'sequential'; readonly kind?: CardKind }
  /** "Import fronts" / "Import backs": one side of one kind (ProjectEditorViewModel.setImages). */
  | { readonly order: 'side'; readonly kind: CardKind; readonly side: Side };

export interface BulkResult {
  readonly cards: readonly CardEntry[];
  readonly assigned: number;
  /** Images that did not fit because the project reached the card limit. */
  readonly skipped: number;
}

const sideKeys = {
  front: { file: 'frontImageFileName', placement: 'frontPlacement', turns: 'frontQuarterTurns' },
  back: { file: 'backImageFileName', placement: 'backPlacement', turns: 'backQuarterTurns' },
} as const;

export const imageOf = (card: CardEntry, side: Side): string | undefined =>
  card[sideKeys[side].file];

export function withImage(card: CardEntry, side: Side, image: ImportedImage): CardEntry {
  return {
    ...card,
    [sideKeys[side].file]: image.fileName,
    [sideKeys[side].placement]: suggestedPlacement(image, card.kind),
    // A new image starts upright; a turn belongs to the image it was made for.
    [sideKeys[side].turns]: 0,
  };
}

/** Cards in display order: one section per kind of the mode, each sorted by `order`. */
export function visibleCards(project: PrintProject): CardEntry[] {
  const kinds = modeCardKinds(project.mode);
  return CARD_KINDS.filter((kind) => kinds.includes(kind)).flatMap((kind) =>
    project.cards.filter((card) => card.kind === kind).sort((a, b) => a.order - b.order),
  );
}

/**
 * Places `images` on empty sides. Pure: ids for new cards come from `newIds` (one per image is
 * always enough). Mirrors Swift `setImages` for `side` targets; `sequential` is the page-level rule.
 */
export function fillImages(
  project: PrintProject,
  images: readonly ImportedImage[],
  target: BulkTarget,
  newIds: readonly string[],
): BulkResult {
  const cards = [...project.cards];
  const indexById = new Map(cards.map((card, index) => [card.id, index]));
  let next = 0;
  let ids = 0;
  const place = (index: number, side: Side): void => {
    const image = images[next];
    const card = cards[index];
    if (image === undefined || card === undefined) return;
    cards[index] = withImage(card, side, image);
    next += 1;
  };

  if (target.order === 'side') {
    cards.forEach((card, index) => {
      if (card.kind === target.kind && imageOf(card, target.side) === undefined) {
        place(index, target.side);
      }
    });
  } else {
    for (const card of visibleCards(project)) {
      const index = indexById.get(card.id);
      if (index === undefined) continue;
      for (const side of ['front', 'back'] as const) {
        if (imageOf(cards[index] ?? card, side) === undefined) place(index, side);
      }
    }
  }

  const kind =
    target.kind ?? modePrimaryKind(project.mode) ?? modeCardKinds(project.mode)[0] ?? 'unified';
  const sides: readonly Side[] = target.order === 'side' ? [target.side] : ['front', 'back'];
  while (next < images.length && cards.length < MAXIMUM_CARDS_PER_PROJECT) {
    const id = newIds[ids];
    if (id === undefined) break;
    ids += 1;
    cards.push(createCardEntry({ id, kind, order: cards.length }));
    for (const side of sides) place(cards.length - 1, side);
  }
  return { cards, assigned: next, skipped: images.length - next };
}

/** A project where `kind`'s cards all share one back image ("Same back for all"). */
export function withSameBack(
  cards: readonly CardEntry[],
  kind: CardKind,
  image: ImportedImage,
): CardEntry[] {
  return cards.map((card) => (card.kind === kind ? withImage(card, 'back', image) : card));
}
