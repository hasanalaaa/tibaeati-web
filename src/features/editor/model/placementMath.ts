import { DEFAULT_PLACEMENT, normalizePlacement } from '@/domain/models/cardImagePlacement';
import type { CardImagePlacement } from '@/domain/models/cardImagePlacement';
import { LOCKED_TEMPLATES } from '@/domain/templates';
import type { CardKind } from '@/domain/templates';

/** One arrow-key / nudge-button step, as a fraction of the card (ImageAdjustmentView.nudgeStep). */
export const NUDGE_STEP = 0.01;
export const NUDGE_STEP_COARSE = 0.05;
export const HISTORY_LIMIT_ADJUST = 50;

export interface ImageDims {
  readonly width: number;
  readonly height: number;
}

/** ProjectEditorViewModel.suggestedPlacement: a slight zoom when image and card ratios differ. */
export function suggestedPlacement(image: ImageDims, kind: CardKind): CardImagePlacement {
  const template = LOCKED_TEMPLATES[kind];
  const imageRatio = image.width / Math.max(image.height, 1);
  const cardRatio = template.widthMicrometres / template.heightMicrometres;
  return { scale: Math.abs(imageRatio - cardRatio) > 0.3 ? 1.08 : 1, offsetX: 0, offsetY: 0 };
}

/** Card aspect ratio (width / height) of a locked template. */
export const cardAspect = (kind: CardKind): number => {
  const t = LOCKED_TEMPLATES[kind];
  return t.widthMicrometres / t.heightMicrometres;
};

/** Dragging by (dx, dy) screen pixels over a canvas of the given size. Offsets are card fractions. */
export function panBy(
  p: CardImagePlacement,
  dx: number,
  dy: number,
  canvas: { readonly width: number; readonly height: number },
): CardImagePlacement {
  if (!(canvas.width > 0 && canvas.height > 0)) return normalizePlacement(p);
  return normalizePlacement({
    ...p,
    offsetX: p.offsetX + dx / canvas.width,
    offsetY: p.offsetY + dy / canvas.height,
  });
}

export function nudge(p: CardImagePlacement, dx: number, dy: number): CardImagePlacement {
  return normalizePlacement({ ...p, offsetX: p.offsetX + dx, offsetY: p.offsetY + dy });
}

/**
 * Multiplies the zoom by `factor`, keeping the image point under `anchor` fixed.
 * `anchor` is in card fractions from the top-left corner (0.5, 0.5 is the centre).
 */
export function zoomAt(
  p: CardImagePlacement,
  factor: number,
  anchor: { readonly x: number; readonly y: number } = { x: 0.5, y: 0.5 },
): CardImagePlacement {
  const current = normalizePlacement(p);
  const next = normalizePlacement({ ...current, scale: current.scale * factor });
  const k = next.scale / current.scale;
  return normalizePlacement({
    scale: next.scale,
    offsetX: anchor.x + (0.5 + current.offsetX - anchor.x) * k - 0.5,
    offsetY: anchor.y + (0.5 + current.offsetY - anchor.y) * k - 0.5,
  });
}

export const setScale = (p: CardImagePlacement, scale: number): CardImagePlacement =>
  normalizePlacement({ ...p, scale });

/** "Smart Fit" (ضبط ذكي): keep the zoom (at least 1) and centre the image. */
export const smartFit = (p: CardImagePlacement): CardImagePlacement =>
  normalizePlacement({ scale: Math.max(1, p.scale), offsetX: 0, offsetY: 0 });

/** The centre button: zero the offsets, keep the zoom. */
export const centre = (p: CardImagePlacement): CardImagePlacement =>
  normalizePlacement({ ...p, offsetX: 0, offsetY: 0 });

/** "Full Reset" (إعادة ضبط كاملة). */
export const fullReset = (): CardImagePlacement => ({ ...DEFAULT_PLACEMENT });

export const samePlacement = (a: CardImagePlacement, b: CardImagePlacement): boolean =>
  a.scale === b.scale && a.offsetX === b.offsetX && a.offsetY === b.offsetY;
