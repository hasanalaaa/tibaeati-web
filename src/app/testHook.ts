// Loaded only in the `test-e2e` build (see main.tsx); production bundles never contain it.
import { createCardEntry } from '@/domain/models/cardEntry';
import { createPrintProject } from '@/domain/models/printProject';
import type { CardKind } from '@/domain/templates';
import type { ProjectMode } from '@/domain/modes';
import { enhanceImage, scanQuality, textToPng } from '@/services/image';
import { storage } from '@/services/storage';
import { syntheticCorpus } from '@/domain/eval/corpus';
import type { Quad } from '@/domain/eval/match';
import { markdownReport, summarize } from '@/domain/eval/metrics';
import type { PageResult } from '@/domain/eval/metrics';
import { detectQuads, evalSyntheticCase, scorePage } from './evalHarness';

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

/** F1: one synthetic case by id, scored against its known truth. */
async function evalSynthetic(id: string): Promise<PageResult> {
  const c = syntheticCorpus().find((x) => x.id === id);
  if (!c) throw new Error(`unknown case ${id}`);
  return evalSyntheticCase(c);
}

/** F1: one of the owner's labelled scans (labels in mm, as /dev/label writes them). */
async function evalLabelled(input: {
  readonly name: string;
  readonly type: string;
  readonly base64: string;
  readonly cards: readonly Quad[];
}): Promise<PageResult> {
  const bytes = Uint8Array.from(atob(input.base64), (ch) => ch.charCodeAt(0));
  const file = new File([bytes], input.name, { type: input.type });
  return scorePage(
    input.name,
    input.cards.length > 0 ? 'cards' : 'blank',
    input.cards,
    await detectQuads(file),
  );
}

/** UX-2: does any ink of the rasterised text touch the PNG's border (i.e. was it clipped)? */
async function textTouchesEdge(text: string, size: number): Promise<boolean> {
  const png = await textToPng(text, { size, weight: 'bold', color: [0, 0, 0], dpi: 300 });
  const bitmap = await createImageBitmap(png.blob);
  const { width: w, height: h } = bitmap;
  const ctx = new OffscreenCanvas(w, h).getContext('2d');
  if (!ctx) throw new Error('2d context unavailable');
  ctx.drawImage(bitmap, 0, 0);
  const d = ctx.getImageData(0, 0, w, h).data;
  const inked = (x: number, y: number) => (d[(y * w + x) * 4 + 3] ?? 0) > 0;
  for (let x = 0; x < w; x += 1) if (inked(x, 0) || inked(x, h - 1)) return true;
  for (let y = 0; y < h; y += 1) if (inked(0, y) || inked(w - 1, y)) return true;
  return false;
}

export function installTestHook(): void {
  Object.assign(window, {
    __tibaeatiTest: {
      storage,
      seedCards,
      syntheticImage,
      render: { enhanceImage, scanQuality, textTouchesEdge },
      eval: {
        caseIds: () => syntheticCorpus().map((x) => x.id),
        synthetic: evalSynthetic,
        labelled: evalLabelled,
        report: (title: string, split: string, results: readonly PageResult[]) => {
          const summary = summarize(results);
          return { summary, markdown: markdownReport(title, split, summary, results) };
        },
      },
    },
  });
}
