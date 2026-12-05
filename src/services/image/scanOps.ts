import {
  CaptureError,
  MARKS_MAX_SIDE,
  measureSide,
  type SideCapture,
} from '@/domain/calibration/paperMarks';
import type { MarkLayout } from '@/domain/calibration/marks';
import { DomainError } from '@/domain/errors';
import type { Size } from '@/domain/geometry';
import { detectCards, type DetectedCard } from '@/domain/scan/cards';
import {
  DOC_QUAD_MAX_SIDE,
  DOC_QUAD_MIN_CONFIDENCE,
  findDocQuad,
  insetQuad,
} from '@/domain/scan/docQuad';
import { enhanceRgba, type EnhanceOptions } from '@/domain/scan/enhance';
import { lumaGrid } from '@/domain/scan/luma';
import {
  METRICS_MAX_SIDE,
  blockiness,
  measureQuality,
  type QualityMetrics,
} from '@/domain/scan/metrics';
import { QUALITY_MAX_SIDE, analyzeQuality } from '@/domain/scan/quality';
import {
  docWarpSize,
  freeWarpSize,
  lanczosWarp,
  rectToQuad,
  type Quad,
} from '@/domain/scan/perspective';
import { lanczosRotate, type RgbaImage } from '@/domain/scan/resample';
import type { ScanQualityReport } from '@/domain/scan/quality';
import { context2d, createCanvas, encode, release } from './canvasOps';
import { fitScale, maxJobPixels } from './budget';
import { probeImage } from './decode';

/** Pixel analysis jobs; run in the render worker, or on the main thread as a fallback. */
export type ScanJob =
  /** CAL-2 / VER-2: one side of the calibration sheet, marks expected at `layout`. */
  | {
      readonly kind: 'marks';
      readonly blob: Blob;
      readonly paper: Size;
      readonly layout: MarkLayout;
    }
  | { readonly kind: 'quality'; readonly blob: Blob }
  | { readonly kind: 'enhance'; readonly blob: Blob; readonly options: EnhanceOptions }
  /** quality@2; `cardLongSideMM` turns pixel widths into millimetres on the printed card. */
  | { readonly kind: 'metrics'; readonly blob: Blob; readonly cardLongSideMM: number }
  | { readonly kind: 'cards'; readonly blob: Blob; readonly pxPerMM: number }
  /** DOCSCAN: the card's outline in a photo; `aspect` is the chosen card's width / height. */
  | { readonly kind: 'docQuad'; readonly blob: Blob; readonly aspect: number }
  | {
      readonly kind: 'docWarp';
      readonly blob: Blob;
      /** In fractions of the photo's width and height. */
      readonly quad: Quad;
      /** The card template to flatten to; absent = the outline's own aspect (DOCS-2 crop). */
      readonly card?: { readonly longMM: number; readonly shortMM: number };
    }
  | {
      readonly kind: 'warp';
      /** Opaque RGBA of the source region. */
      readonly rgba: Uint8ClampedArray;
      readonly width: number;
      readonly height: number;
      /** The upright card: its size, and its centre and angle in the source. */
      readonly out: { readonly width: number; readonly height: number };
      readonly cx: number;
      readonly cy: number;
      readonly angle: number;
    };

export interface DocOutline {
  /** In fractions of the photo's width and height. */
  readonly quad: Quad;
  /** False: nothing convincing was found and `quad` is the inset starting box. */
  readonly detected: boolean;
  /** Photo width / height. */
  readonly aspect: number;
}

export type ScanResult =
  SideCapture | ScanQualityReport | QualityMetrics | Blob | readonly DetectedCard[] | DocOutline;

async function encodePng(image: RgbaImage): Promise<Blob> {
  const canvas = createCanvas(image.width, image.height);
  try {
    const pixels = new ImageData(new Uint8ClampedArray(image.data), image.width, image.height);
    context2d(canvas).putImageData(pixels, 0, 0);
    return await encode(canvas, 'image/png');
  } finally {
    release(canvas);
  }
}

/**
 * Upright RGBA. The browser pre-shrinks to `maxLongest` (cheap, bounds memory); the final
 * downscale for analysis is our own box filter (D10), so ≥ 4x headroom keeps it deterministic.
 */
async function rgba(
  blob: Blob,
  maxLongest: number,
  maxPixels: number,
): Promise<{ data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number }> {
  const probe = await probeImage(blob).catch(() => undefined);
  const options: ImageBitmapOptions = { imageOrientation: 'from-image' };
  if (probe) {
    const k = fitScale(probe.width, probe.height, maxPixels, maxLongest);
    if (k < 1) {
      // Width only: the browser keeps the aspect ratio (see decodeImage).
      options.resizeWidth = Math.max(1, Math.floor(probe.width * k));
      options.resizeQuality = 'high';
    }
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob, options);
  } catch {
    throw new DomainError({ code: 'imageDecodingFailed' });
  }
  const { width, height } = bitmap;
  const canvas = createCanvas(width, height);
  try {
    const ctx = context2d(canvas, true);
    ctx.drawImage(bitmap, 0, 0);
    return { data: ctx.getImageData(0, 0, width, height).data, width, height };
  } finally {
    bitmap.close();
    release(canvas);
  }
}

export async function executeScan(job: ScanJob): Promise<ScanResult> {
  switch (job.kind) {
    case 'marks': {
      const img = await rgba(job.blob, MARKS_MAX_SIDE * 2, maxJobPixels('analysis'));
      const large = lumaGrid(img.data, img.width, img.height, MARKS_MAX_SIDE);
      const small = lumaGrid(img.data, img.width, img.height, DOC_QUAD_MAX_SIDE);
      try {
        return { side: measureSide(small, large, job.paper, job.layout) };
      } catch (error) {
        if (error instanceof CaptureError) return { failure: error.failure };
        throw error;
      }
    }
    case 'quality': {
      const img = await rgba(job.blob, QUALITY_MAX_SIDE * 4, maxJobPixels('analysis'));
      return analyzeQuality(lumaGrid(img.data, img.width, img.height, QUALITY_MAX_SIDE));
    }
    case 'metrics': {
      // Stored size: JPEG block borders only line up on the pixels as saved.
      const img = await rgba(job.blob, Number.POSITIVE_INFINITY, maxJobPixels('analysis'));
      const grid = lumaGrid(img.data, img.width, img.height, METRICS_MAX_SIDE);
      const pxPerMM = Math.max(grid.width, grid.height) / job.cardLongSideMM;
      return measureQuality(grid, pxPerMM, blockiness(img.data, img.width, img.height));
    }
    case 'cards': {
      // The overview is rendered at the size detection wants; decode it 1:1.
      const img = await rgba(job.blob, Number.POSITIVE_INFINITY, maxJobPixels('analysis'));
      return detectCards(img.data, img.width, img.height, job.pxPerMM);
    }
    case 'warp': {
      const src = { data: job.rgba, width: job.width, height: job.height };
      return encodePng(
        lanczosRotate(src, job.out.width, job.out.height, job.cx, job.cy, job.angle),
      );
    }
    case 'docQuad': {
      const img = await rgba(job.blob, DOC_QUAD_MAX_SIDE * 4, maxJobPixels('analysis'));
      const grid = lumaGrid(img.data, img.width, img.height, DOC_QUAD_MAX_SIDE);
      const found = findDocQuad(grid, job.aspect);
      const detected = found !== undefined && found.confidence >= DOC_QUAD_MIN_CONFIDENCE;
      // Grid pixel centres sit half a pixel in from their edges.
      const quad = detected
        ? found.quad.map(([x, y]) => [x + 0.5, y + 0.5] as const)
        : insetQuad(grid.width, grid.height, job.aspect);
      const [a, b, c, d] = quad.map(([x, y]) => [x / grid.width, y / grid.height] as const);
      if (!a || !b || !c || !d) throw new Error('outline needs four corners');
      return { quad: [a, b, c, d], detected, aspect: img.width / img.height };
    }
    case 'docWarp': {
      // ponytail: one pass over the whole card (≤ 2022 × 1275 out); tile if budgets ever shrink.
      const img = await rgba(job.blob, Number.POSITIVE_INFINITY, maxJobPixels('analysis'));
      const [a, b, c, d] = job.quad.map(([x, y]) => [x * img.width, y * img.height] as const);
      if (!a || !b || !c || !d) throw new Error('outline needs four corners');
      const quad: Quad = [a, b, c, d];
      const size = job.card
        ? docWarpSize(quad, img.width, img.height, job.card)
        : freeWarpSize(quad, img.width, img.height);
      const h = rectToQuad(size.width, size.height, quad);
      if (!h) throw new Error('degenerate outline');
      return encodePng(lanczosWarp(img, size.width, size.height, h, size.shrink));
    }
    case 'enhance': {
      // Card artwork never needs more than the budget allows (85.6 mm at 600 dpi is ~2000 px).
      const img = await rgba(job.blob, Number.POSITIVE_INFINITY, maxJobPixels('enhance'));
      enhanceRgba(img.data, img.width, img.height, job.options);
      const canvas = createCanvas(img.width, img.height);
      try {
        context2d(canvas).putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
        return await encode(canvas, 'image/jpeg', 0.95);
      } finally {
        release(canvas);
      }
    }
  }
}
