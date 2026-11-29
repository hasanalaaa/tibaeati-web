import { DomainError } from '@/domain/errors';
import { detectCards, type DetectedCard } from '@/domain/scan/cards';
import { enhanceRgba } from '@/domain/scan/enhance';
import { detectFrame } from '@/domain/scan/frame';
import { lumaGrid } from '@/domain/scan/luma';
import type { ScannedSheet } from '@/domain/scan/pipeline';
import { QUALITY_MAX_SIDE, analyzeQuality } from '@/domain/scan/quality';
import { lanczosRotate } from '@/domain/scan/resample';
import type { ScanQualityReport } from '@/domain/scan/quality';
import { context2d, createCanvas, encode, release } from './canvasOps';
import { fitScale, maxJobPixels } from './budget';
import { probeImage } from './decode';

/** Pixel analysis jobs; run in the render worker, or on the main thread as a fallback. */
export type ScanJob =
  | { readonly kind: 'sheet'; readonly blob: Blob; readonly maxSide: number }
  | { readonly kind: 'quality'; readonly blob: Blob }
  | { readonly kind: 'enhance'; readonly blob: Blob }
  | { readonly kind: 'cards'; readonly blob: Blob; readonly pxPerMM: number }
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

export type ScanResult = ScannedSheet | ScanQualityReport | Blob | readonly DetectedCard[];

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
    case 'sheet': {
      const img = await rgba(job.blob, job.maxSide * 4, maxJobPixels('analysis'));
      const grid = lumaGrid(img.data, img.width, img.height, job.maxSide);
      return {
        frame: detectFrame(grid, img.width, img.height),
        width: img.width,
        height: img.height,
      };
    }
    case 'quality': {
      const img = await rgba(job.blob, QUALITY_MAX_SIDE * 4, maxJobPixels('analysis'));
      return analyzeQuality(lumaGrid(img.data, img.width, img.height, QUALITY_MAX_SIDE));
    }
    case 'cards': {
      // The overview is rendered at the size detection wants; decode it 1:1.
      const img = await rgba(job.blob, Number.POSITIVE_INFINITY, maxJobPixels('analysis'));
      return detectCards(img.data, img.width, img.height, job.pxPerMM);
    }
    case 'warp': {
      const src = { data: job.rgba, width: job.width, height: job.height };
      const card = lanczosRotate(src, job.out.width, job.out.height, job.cx, job.cy, job.angle);
      const canvas = createCanvas(card.width, card.height);
      try {
        const pixels = new ImageData(new Uint8ClampedArray(card.data), card.width, card.height);
        context2d(canvas).putImageData(pixels, 0, 0);
        return await encode(canvas, 'image/png');
      } finally {
        release(canvas);
      }
    }
    case 'enhance': {
      // Card artwork never needs more than the budget allows (85.6 mm at 600 dpi is ~2000 px).
      const img = await rgba(job.blob, Number.POSITIVE_INFINITY, maxJobPixels('enhance'));
      enhanceRgba(img.data, img.width, img.height);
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
