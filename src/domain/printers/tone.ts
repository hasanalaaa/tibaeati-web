import { z } from '@/lib/validation';
import type { Color, DrawOp } from '../calibration/sheetPrimitives';
import type { Rect, Size } from '../geometry';

/**
 * COLOR (plan §5.11): a printer + paper tone correction the user picks by eye from a printed strip.
 * Every curve keeps 0 and 255 fixed, so paper white stays white and black stays black.
 */
export const ToneAdjustmentSchema = z.object({
  /** > 1 darkens the mid-tones, < 1 lightens them. */
  gamma: z.number().min(0.5).max(2),
  /** S-curve strength: > 0 more contrast, < 0 less. */
  contrast: z.number().min(-1).max(1),
  /** > 0 warmer (more red, less blue), < 0 cooler. */
  warmth: z.number().min(-0.3).max(0.3),
});
export type ToneAdjustment = z.output<typeof ToneAdjustmentSchema>;

/** The strip's rows, darkest first; row 3 is unchanged. */
export const TONE_STEPS = [
  { gamma: 1.2, contrast: 0.2 },
  { gamma: 1.1, contrast: 0.1 },
  { gamma: 1, contrast: 0 },
  { gamma: 0.91, contrast: -0.1 },
  { gamma: 0.83, contrast: -0.2 },
] as const;

export const TONE_TEMPERATURES = ['warm', 'neutral', 'cool'] as const;
export type ToneTemperature = (typeof TONE_TEMPERATURES)[number];
const WARMTH: Record<ToneTemperature, number> = { warm: 0.06, neutral: 0, cool: -0.06 };

/** `step` is 1-based, as printed on the strip. */
export function toneFor(step: number, temperature: ToneTemperature): ToneAdjustment {
  const s = TONE_STEPS[step - 1] ?? TONE_STEPS[2];
  return { gamma: s.gamma, contrast: s.contrast, warmth: WARMTH[temperature] };
}

/** The strip cell a stored tone came from, for showing the saved choice. */
export function toneChoice(
  tone: ToneAdjustment,
): { step: number; temperature: ToneTemperature } | undefined {
  const step = TONE_STEPS.findIndex((s) => s.gamma === tone.gamma && s.contrast === tone.contrast);
  const temperature = TONE_TEMPERATURES.find((t) => WARMTH[t] === tone.warmth);
  return step >= 0 && temperature ? { step: step + 1, temperature } : undefined;
}

export const isNeutralTone = (t: ToneAdjustment): boolean =>
  t.gamma === 1 && t.contrast === 0 && t.warmth === 0;

function curve(gamma: number, contrast: number): Uint8Array {
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v += 1) {
    const x = v / 255;
    // Monotonic for |contrast| <= 1: the slope is at least 1 - |contrast|.
    const s = x - contrast * x * (1 - x) * (1 - 2 * x);
    lut[v] = Math.round(255 * Math.min(1, Math.max(0, s)) ** gamma);
  }
  return lut;
}

/** Applies `tone` to RGBA pixels in place (alpha untouched). */
export function applyTone(data: Uint8ClampedArray, tone: ToneAdjustment): void {
  if (isNeutralTone(tone)) return;
  const r = curve(tone.gamma * (1 - tone.warmth), tone.contrast);
  const g = curve(tone.gamma, tone.contrast);
  const b = curve(tone.gamma * (1 + tone.warmth), tone.contrast);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r[data[i] ?? 0] ?? 0;
    data[i + 1] = g[data[i + 1] ?? 0] ?? 0;
    data[i + 2] = b[data[i + 2] ?? 0] ?? 0;
  }
}

const SKIN: Color = [0.87, 0.68, 0.56];
const HAIR: Color = [0.22, 0.16, 0.12];
const SHIRT: Color = [0.16, 0.24, 0.42];
const BACKDROP: Color = [0.86, 0.9, 0.95];
const CARD_BANDS: readonly Color[] = [
  [0.85, 0.15, 0.15],
  [0.15, 0.6, 0.25],
  [0.15, 0.3, 0.8],
  [0.95, 0.8, 0.1],
];
const GRAY_STEPS = 6;

/** A sample portrait (left) and card (right) filling `size`, in points. */
export function toneSampleOps(size: Size): DrawOp[] {
  const w = size.width;
  const h = size.height;
  const pw = w * 0.4;
  const ops: DrawOp[] = [
    { kind: 'fillRect', rect: { x: 0, y: 0, width: w, height: h }, color: [1, 1, 1] },
    { kind: 'fillRect', rect: { x: 0, y: 0, width: pw, height: h }, color: BACKDROP },
    {
      kind: 'ellipse',
      rect: { x: pw * 0.1, y: h * 0.72, width: pw * 0.8, height: h * 0.6 },
      fill: SHIRT,
    },
    {
      kind: 'ellipse',
      rect: { x: pw * 0.27, y: h * 0.12, width: pw * 0.46, height: h * 0.34 },
      fill: HAIR,
    },
    {
      kind: 'ellipse',
      rect: { x: pw * 0.3, y: h * 0.2, width: pw * 0.4, height: h * 0.5 },
      fill: SKIN,
    },
  ];
  const card: Rect = { x: pw + w * 0.05, y: h * 0.1, width: w * 0.5, height: h * 0.8 };
  const band = (card.height * 0.5) / CARD_BANDS.length;
  CARD_BANDS.forEach((color, i) => {
    ops.push({
      kind: 'fillRect',
      rect: { x: card.x, y: card.y + i * band, width: card.width, height: band },
      color,
    });
  });
  const cell = card.width / GRAY_STEPS;
  for (let i = 0; i < GRAY_STEPS; i += 1) {
    const v = i / (GRAY_STEPS - 1);
    ops.push({
      kind: 'fillRect',
      rect: {
        x: card.x + i * cell,
        y: card.y + card.height * 0.6,
        width: cell,
        height: card.height * 0.4,
      },
      color: [v, v, v],
    });
  }
  ops.push({
    kind: 'strokeRect',
    rect: card,
    stroke: { width: 0.5, color: [0, 0, 0], alpha: 1 },
  });
  return ops;
}

export interface ToneSwatch {
  /** Image source name the strip's ops draw this swatch from. */
  readonly source: string;
  readonly size: Size;
  readonly tone: ToneAdjustment;
}

export interface ToneStripSheet {
  readonly pageSize: Size;
  readonly ops: readonly DrawOp[];
  readonly swatches: readonly ToneSwatch[];
}

const MARGIN = 36;
const HEADER = 54;
const GAP = 10;
const LABEL = 18;

/** One page: 5 tone rows × warm/neutral/cool columns, numbered so the user can name the best. */
export function toneStripSheet(pageSize: Size): ToneStripSheet {
  const columns = TONE_TEMPERATURES.length;
  const rows = TONE_STEPS.length;
  const colWidth = (pageSize.width - 2 * MARGIN - LABEL - (columns - 1) * GAP) / columns;
  const rowHeight = (pageSize.height - 2 * MARGIN - HEADER - (rows - 1) * GAP) / rows;
  // Keep the sample's 2.5 : 1 shape whatever the paper.
  const size = { width: colWidth, height: Math.min(rowHeight, colWidth / 2.5) };
  const ops: DrawOp[] = [
    {
      kind: 'text',
      content: { kind: 'key', key: 'tone.strip.title' },
      center: { x: pageSize.width / 2, y: MARGIN + 12 },
      size: 14,
      weight: 'bold',
      color: [0, 0, 0],
    },
  ];
  const swatches: ToneSwatch[] = [];
  TONE_TEMPERATURES.forEach((temperature, c) => {
    const x = MARGIN + LABEL + c * (colWidth + GAP);
    ops.push({
      kind: 'text',
      content: { kind: 'key', key: `tone.temperature.${temperature}` },
      center: { x: x + colWidth / 2, y: MARGIN + HEADER - 12 },
      size: 11,
      weight: 'semibold',
      color: [0, 0, 0],
    });
    for (let r = 0; r < rows; r += 1) {
      const y = MARGIN + HEADER + r * (rowHeight + GAP);
      const source = `tone-${r + 1}-${temperature}`;
      swatches.push({ source, size, tone: toneFor(r + 1, temperature) });
      ops.push({
        kind: 'image',
        source,
        rect: { x, y, width: size.width, height: size.height },
        fit: {
          kind: 'document',
          fillFrame: true,
          placement: { scale: 1, offsetX: 0, offsetY: 0 },
          quarterTurns: 0,
        },
        mirrorX: false,
        mirrorY: false,
      });
      if (c === 0) {
        ops.push({
          kind: 'text',
          content: { kind: 'literal', text: String(r + 1) },
          center: { x: MARGIN + LABEL / 2, y: y + size.height / 2 },
          size: 14,
          weight: 'bold',
          color: [0, 0, 0],
        });
      }
    }
  });
  return { pageSize, ops, swatches };
}
