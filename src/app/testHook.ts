// Loaded only in the `test-e2e` build (see main.tsx); production bundles never contain it.
import { createCardEntry } from '@/domain/models/cardEntry';
import { createPrintProject } from '@/domain/models/printProject';
import type { CardKind } from '@/domain/templates';
import type { ProjectMode } from '@/domain/modes';
import { enhanceImage, scanQuality } from '@/services/image';
import { storage } from '@/services/storage';

export interface SeedCard {
  readonly kind: CardKind;
  /** CSS colour of a synthetic front image, or null for no image. */
  readonly front: string | null;
  readonly back: string | null;
}

async function syntheticImage(color: string, width = 1200, height = 760): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2d context unavailable');
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, width, height);
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
}

async function seedCards(input: {
  readonly name: string;
  readonly mode: ProjectMode;
  readonly cards: readonly SeedCard[];
}): Promise<string> {
  const store = storage();
  const put = async (color: string | null) =>
    color === null
      ? undefined
      : store.blobs.put(await syntheticImage(color), { mimeType: 'image/jpeg' });
  const cards = [];
  for (const [order, card] of input.cards.entries()) {
    const front = await put(card.front);
    const back = await put(card.back);
    cards.push(
      createCardEntry({
        kind: card.kind,
        order,
        ...(front === undefined ? {} : { frontImageFileName: front }),
        ...(back === undefined ? {} : { backImageFileName: back }),
      }),
    );
  }
  const project = createPrintProject({ name: input.name, mode: input.mode, cards }, new Date());
  await store.projects.save(project);
  return project.id;
}

export function installTestHook(): void {
  Object.assign(window, {
    __tibaeatiTest: { storage, seedCards, syntheticImage, render: { enhanceImage, scanQuality } },
  });
}
