import type { Rect } from '../geometry';
import { mmToPoints } from '../units';

/** BatchRenderer plan-key codec: `t:` text and `q:` QR payload joined by U+0001. */
const SEPARATOR = '\u0001';

export interface OverlayPlan {
  readonly text: string | null;
  readonly qrPayload: string | null;
}

export function encodePlan(text: string | null, qr: string | null): string {
  const parts: string[] = [];
  if (text !== null) parts.push(`t:${text}`);
  if (qr !== null) parts.push(`q:${qr}`);
  return parts.join(SEPARATOR);
}

export function decodePlan(key: string | undefined): OverlayPlan | null {
  if (key === undefined || key === '') return null;
  let text: string | null = null;
  let qrPayload: string | null = null;
  for (const part of key.split(SEPARATOR)) {
    if (part.startsWith('t:')) text = part.slice(2);
    else if (part.startsWith('q:')) qrPayload = part.slice(2);
  }
  return text === null && qrPayload === null ? null : { text, qrPayload };
}

/** BatchRenderer.safeRect: the card inset by the safe area, or the card when that leaves < 4 pt. */
export function overlaySafeRect(card: Rect, safeAreaMM: number): Rect {
  const inset = mmToPoints(Math.max(0, safeAreaMM));
  const safe = {
    x: card.x + inset,
    y: card.y + inset,
    width: card.width - 2 * inset,
    height: card.height - 2 * inset,
  };
  return safe.width > 4 && safe.height > 4 ? safe : card;
}

/** QR: 32 % of the safe width, top-right corner, 0.6 mm from the edges (the only corner Swift uses). */
export const QR_SIDE_FRACTION = 0.32;
export const QR_QUIET_ZONE_MODULES = 4;

/**
 * Module geometry of a QR placed in the safe rect: integer unit (like Swift's rasterised
 * modules), 4-module quiet zone, top-right. Returns undefined when it cannot be drawn.
 */
export function qrPlacement(safe: Rect, modules: number): { rect: Rect; unit: number } | undefined {
  const requested = safe.width * QR_SIDE_FRACTION;
  if (requested < 12 || modules < 21) return undefined;
  const total = modules + 2 * QR_QUIET_ZONE_MODULES;
  const unit = Math.floor(requested / total);
  if (unit < 1) return undefined;
  const side = unit * total;
  const margin = mmToPoints(0.6);
  return {
    rect: { x: safe.x + safe.width - side - margin, y: safe.y + margin, width: side, height: side },
    unit,
  };
}

/** Bottom bar: 24 % of the safe height, at most 11 mm, full safe width; text 9 pt semibold. */
export const TEXT_BAR_FRACTION = 0.24;
export const TEXT_BAR_SIZE = 9;
export const TEXT_MIN_SIZE = 5;
export const TEXT_SIZE_STEP = 0.5;

export function textBarRect(safe: Rect): Rect {
  const height = Math.min(safe.height * TEXT_BAR_FRACTION, mmToPoints(11));
  return { x: safe.x, y: safe.y + safe.height - height, width: safe.width, height };
}

/**
 * BatchRenderer.drawText fit loop: the largest size from `size` down to 5 pt (step 0.5) whose
 * greedy word wrap fits `maxWidth` x `maxHeight`; undefined when nothing fits (Swift draws
 * nothing rather than clipping mid-glyph). `measure` returns a line's width at a size.
 */
export function fitText(
  text: string,
  maxWidth: number,
  maxHeight: number,
  size: number,
  measure: (line: string, size: number) => number,
  lineHeight = 1.2,
): { size: number; lines: string[] } | undefined {
  const words = text.split(/\s+/).filter((w) => w !== '');
  if (words.length === 0) return undefined;
  for (let s = size; s >= TEXT_MIN_SIZE; s -= TEXT_SIZE_STEP) {
    const lines: string[] = [];
    let fits = true;
    for (const word of words) {
      if (measure(word, s) > maxWidth) {
        fits = false;
        break;
      }
      const last = lines.at(-1);
      const joined = last === undefined ? word : `${last} ${word}`;
      if (last !== undefined && measure(joined, s) <= maxWidth) lines[lines.length - 1] = joined;
      else lines.push(word);
    }
    if (fits && lines.length * s * lineHeight <= maxHeight) return { size: s, lines };
  }
  return undefined;
}
