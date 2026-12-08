import { applyPrintColor, hasColorWork, type PrintColor } from '@/domain/printers/printColor';
import type { Color, DrawOp, StrokeStyle, TextWeight } from '@/domain/calibration/sheetPrimitives';
import { fitText } from '@/domain/batch/overlayPlan';
import { MAXIMUM_STORED_IMAGE_DIMENSION } from '@/domain/constants';
import { DomainError } from '@/domain/errors';
import type { Size } from '@/domain/geometry';
import { decodeImage } from './decode';
import { CANVAS_PIXEL_BUDGET, fitSize } from './budget';
import { EXPORT_JPEG_QUALITY, canvasGeometry, contentPlacement } from './placement';

/**
 * Browser-only: executes drawing primitives on a 2D canvas. Runs unchanged in a Worker
 * (OffscreenCanvas) or on the main thread (HTMLCanvasElement). Not covered by Node tests; the
 * geometry it applies comes from the pure, tested `placement.ts`.
 */

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;
type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export type RasterFormat = 'image/png' | 'image/jpeg';

export interface RasterJob {
  readonly widthPt: number;
  readonly heightPt: number;
  readonly dpi: number;
  readonly ops: readonly DrawOp[];
  /** Image sources by `DrawOp.source`; decoded one at a time and released immediately. */
  readonly sources: Readonly<Record<string, Blob>>;
  readonly format: RasterFormat;
  readonly quality?: number;
  /** COLOR: the printer's tone and colour profile, applied to the finished raster. */
  readonly color?: PrintColor;
}

export interface RasterResult {
  readonly blob: Blob;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  readonly dpi: number;
  readonly reduced: boolean;
}

export interface TextStyle {
  readonly size: number;
  readonly weight: TextWeight;
  readonly color: Color;
  readonly dpi: number;
}

export interface TextRaster {
  readonly blob: Blob;
  /** Size of the measured text box in points (place it centred on the anchor). */
  readonly widthPt: number;
  readonly heightPt: number;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
}

/** Thrown when this environment has no usable 2D canvas (e.g. a Worker without OffscreenCanvas 2D). */
export class CanvasUnavailableError extends Error {
  constructor() {
    super('2D canvas unavailable');
    this.name = 'CanvasUnavailableError';
  }
}

export function createCanvas(width: number, height: number): AnyCanvas {
  // A canvas over the cap draws nothing on iOS; fail loudly so the caller's budget bug shows.
  if (width * height > CANVAS_PIXEL_BUDGET) throw new DomainError({ code: 'imageEncodingFailed' });
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  if (typeof document === 'undefined') throw new CanvasUnavailableError();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export function context2d(canvas: AnyCanvas, alpha = false): Ctx2D {
  // Narrowed per canvas type so each getContext overload resolves to its exact context type.
  const ctx: Ctx2D | null =
    'convertToBlob' in canvas
      ? canvas.getContext('2d', { alpha })
      : canvas.getContext('2d', { alpha });
  if (!ctx) throw new CanvasUnavailableError();
  return ctx;
}

export async function encode(
  canvas: AnyCanvas,
  type: RasterFormat,
  quality?: number,
): Promise<Blob> {
  if ('convertToBlob' in canvas) {
    return canvas.convertToBlob(quality === undefined ? { type } : { type, quality });
  }
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new DomainError({ code: 'imageEncodingFailed' }));
      },
      type,
      quality,
    );
  });
}

/** Frees the backing store now instead of at garbage collection (matters on iOS Safari). */
export function release(canvas: AnyCanvas): void {
  canvas.width = 0;
  canvas.height = 0;
}

const css = (c: Color, alpha = 1): string =>
  `rgba(${Math.round(c[0] * 255)}, ${Math.round(c[1] * 255)}, ${Math.round(c[2] * 255)}, ${alpha})`;

const WEIGHTS: Readonly<Record<TextWeight, number>> = { regular: 400, semibold: 600, bold: 700 };
const FONT_STACK = '-apple-system, system-ui, "Segoe UI", Roboto, "Noto Naskh Arabic", sans-serif';
/** UIFont system line height is ~1.19 x size; the text box is centred on its anchor like Swift. */
export const TEXT_LINE_HEIGHT = 1.2;
/** UX-2: room around the measured ink, as a share of the font size. */
const TEXT_PAD_EM = 0.1;

const fontFor = (size: number, weight: TextWeight): string =>
  `${WEIGHTS[weight]} ${size}px ${FONT_STACK}`;

function applyStroke(ctx: Ctx2D, s: StrokeStyle): void {
  ctx.lineWidth = s.width;
  ctx.strokeStyle = css(s.color, s.alpha);
  ctx.lineCap = s.cap ?? 'butt';
  ctx.setLineDash(s.dash ? [...s.dash] : []);
}

async function drawOps(
  ctx: Ctx2D,
  ops: readonly DrawOp[],
  sources: Readonly<Record<string, Blob>>,
): Promise<void> {
  for (const op of ops) {
    switch (op.kind) {
      case 'fillRect':
        ctx.fillStyle = css(op.color);
        ctx.fillRect(op.rect.x, op.rect.y, op.rect.width, op.rect.height);
        break;
      case 'path':
        ctx.beginPath();
        for (const [a, b] of op.segments) {
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
        }
        applyStroke(ctx, op.stroke);
        ctx.stroke();
        break;
      case 'strokeRect':
        ctx.beginPath();
        ctx.rect(op.rect.x, op.rect.y, op.rect.width, op.rect.height);
        applyStroke(ctx, op.stroke);
        ctx.stroke();
        break;
      case 'ellipse': {
        const r = op.rect;
        ctx.beginPath();
        ctx.ellipse(
          r.x + r.width / 2,
          r.y + r.height / 2,
          r.width / 2,
          r.height / 2,
          0,
          0,
          Math.PI * 2,
        );
        if (op.fill) {
          ctx.fillStyle = css(op.fill);
          ctx.fill();
        }
        if (op.stroke) {
          applyStroke(ctx, op.stroke);
          ctx.stroke();
        }
        break;
      }
      case 'textBlock': {
        const measure = (line: string, size: number) => {
          ctx.font = fontFor(size, op.weight);
          return ctx.measureText(line).width;
        };
        // UIKit draws inside the rect inset 1 pt horizontally, top-aligned.
        const fit = fitText(
          op.text,
          op.rect.width - 2,
          op.rect.height,
          op.size,
          measure,
          TEXT_LINE_HEIGHT,
        );
        if (!fit) break;
        ctx.save();
        ctx.beginPath();
        ctx.rect(op.rect.x, op.rect.y, op.rect.width, op.rect.height);
        ctx.clip();
        ctx.font = fontFor(fit.size, op.weight);
        ctx.fillStyle = css(op.color);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.direction = 'rtl';
        fit.lines.forEach((line, i) => {
          ctx.fillText(
            line,
            op.rect.x + op.rect.width / 2,
            op.rect.y + i * fit.size * TEXT_LINE_HEIGHT,
          );
        });
        ctx.restore();
        break;
      }
      case 'text': {
        if (op.content.kind !== 'literal') {
          throw new DomainError({ code: 'exportFailed', reason: 'untranslated text' });
        }
        ctx.save();
        ctx.translate(op.center.x, op.center.y);
        if (op.rotatedCCW) ctx.rotate(-Math.PI / 2);
        ctx.font = fontFor(op.size, op.weight);
        ctx.fillStyle = css(op.color);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.direction = 'rtl';
        ctx.fillText(op.content.text, 0, 0);
        ctx.restore();
        break;
      }
      case 'clip':
        ctx.save();
        ctx.beginPath();
        for (const r of op.rects) ctx.rect(r.x, r.y, r.width, r.height);
        ctx.clip(op.evenOdd ? 'evenodd' : 'nonzero');
        await drawOps(ctx, op.ops, sources);
        ctx.restore();
        break;
      case 'image': {
        const blob = sources[op.source];
        if (!blob) throw new DomainError({ code: 'missingImage', fileName: op.source });
        const bitmap = await decodeImage(blob);
        try {
          const r = op.rect;
          const placement = contentPlacement(
            op.fit,
            { width: bitmap.width, height: bitmap.height },
            { width: r.width, height: r.height },
          );
          const d = placement.drawRect;
          ctx.save();
          ctx.beginPath();
          ctx.rect(r.x, r.y, r.width, r.height);
          ctx.clip();
          ctx.translate(r.x + r.width / 2, r.y + r.height / 2);
          ctx.scale(op.mirrorX ? -1 : 1, op.mirrorY ? -1 : 1);
          ctx.rotate((placement.quarterTurns * Math.PI) / 2);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(bitmap, d.x, d.y, d.width, d.height);
          ctx.restore();
        } finally {
          bitmap.close();
        }
        break;
      }
      case 'pdfPage':
        throw new DomainError({
          code: 'exportFailed',
          reason: 'PDF pages cannot be rasterised here',
        });
    }
  }
}

/** Renders `job.ops` (points, top-left origin) on a canvas within `CANVAS_PIXEL_BUDGET`. */
export async function executeRaster(job: RasterJob): Promise<RasterResult> {
  const size: Size = { width: job.widthPt, height: job.heightPt };
  const g = canvasGeometry(size, job.dpi, CANVAS_PIXEL_BUDGET);
  const canvas = createCanvas(g.pixelWidth, g.pixelHeight);
  try {
    const ctx = context2d(canvas);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, g.pixelWidth, g.pixelHeight);
    ctx.scale(g.scaleX, g.scaleY);
    await drawOps(ctx, job.ops, job.sources);
    if (hasColorWork(job.color)) {
      const pixels = ctx.getImageData(0, 0, g.pixelWidth, g.pixelHeight);
      applyPrintColor(pixels.data, job.color);
      ctx.putImageData(pixels, 0, 0);
    }
    const blob = await encode(
      canvas,
      job.format,
      job.format === 'image/jpeg' ? job.quality : undefined,
    );
    return {
      blob,
      pixelWidth: g.pixelWidth,
      pixelHeight: g.pixelHeight,
      dpi: g.dpi,
      reduced: g.reduced,
    };
  } finally {
    release(canvas);
  }
}

/** Shaped text (Arabic included) as a transparent PNG; pdf-lib cannot shape Arabic itself. */
export async function executeText(text: string, style: TextStyle): Promise<TextRaster> {
  const probe = createCanvas(1, 1);
  let half: { x: number; y: number };
  try {
    const ctx = context2d(probe);
    ctx.font = fontFor(style.size, style.weight);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.direction = 'rtl';
    const m = ctx.measureText(text);
    // Ink (Arabic marks, tall Latin) can reach past the advance box; keep the box centred on the
    // anchor and wide enough for both, plus padding, so nothing is clipped.
    const pad = style.size * TEXT_PAD_EM;
    half = {
      x: Math.max(m.width / 2, m.actualBoundingBoxLeft || 0, m.actualBoundingBoxRight || 0) + pad,
      y:
        Math.max(
          (style.size * TEXT_LINE_HEIGHT) / 2,
          m.actualBoundingBoxAscent || 0,
          m.actualBoundingBoxDescent || 0,
        ) + pad,
    };
  } finally {
    release(probe);
  }
  const widthPt = Math.max(1, 2 * half.x);
  const heightPt = 2 * half.y;
  const g = canvasGeometry({ width: widthPt, height: heightPt }, style.dpi);
  const canvas = createCanvas(g.pixelWidth, g.pixelHeight);
  try {
    const ctx = context2d(canvas, true);
    ctx.scale(g.scaleX, g.scaleY);
    ctx.font = fontFor(style.size, style.weight);
    ctx.fillStyle = css(style.color);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.direction = 'rtl';
    ctx.fillText(text, widthPt / 2, heightPt / 2);
    const blob = await encode(canvas, 'image/png');
    return { blob, widthPt, heightPt, pixelWidth: g.pixelWidth, pixelHeight: g.pixelHeight };
  } finally {
    release(canvas);
  }
}

/**
 * ImageStore's cap: a stored image is at most MAXIMUM_STORED_IMAGE_DIMENSION px on its long side.
 * A larger one is re-encoded smaller (PNG stays PNG, anything else becomes JPEG); undefined means
 * it already fits and the original bytes are kept.
 */
export async function fitStoredImage(
  blob: Blob,
  size: Size,
): Promise<{ readonly blob: Blob; readonly size: Size } | undefined> {
  if (Math.max(size.width, size.height) <= MAXIMUM_STORED_IMAGE_DIMENSION) return undefined;
  const bitmap = await decodeImage(blob);
  try {
    // The canvas cap applies too: 8000 × 6000 would be a 48 MP canvas, blank on iOS.
    const target = fitSize(
      size.width,
      size.height,
      CANVAS_PIXEL_BUDGET,
      MAXIMUM_STORED_IMAGE_DIMENSION,
    );
    const canvas = createCanvas(target.width, target.height);
    const png = blob.type === 'image/png';
    const ctx = context2d(canvas, png);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, target.width, target.height);
    const out = png
      ? await encode(canvas, 'image/png')
      : await encode(canvas, 'image/jpeg', EXPORT_JPEG_QUALITY);
    return { blob: out, size: target };
  } finally {
    bitmap.close();
  }
}
