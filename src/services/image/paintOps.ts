import type { Point, Rect, Size } from '@/domain/geometry';
import { insetBy } from '@/domain/geometry';
import type { LayoutSlot } from '@/domain/layout/types';
import type { DuplexBindingEdge } from '@/domain/models/projectSettings';
import { mmToPoints } from '@/domain/units';
import { cropMarkSegments, registrationMarkSegments } from '../pdf/pagePlan';

/**
 * Screen-side helpers for the preview. Pages are rasterised by `renderRaster` from the same
 * DrawOp list the PDF writer uses; this file only places those rasters on visible canvases and
 * holds the coordinate maths (flip, composite, hit-testing, overlay geometry) that needs tests.
 */

/** Canvas 2D matrix `[a, b, c, d, e, f]`, as taken by `setTransform`. */
export type Matrix = readonly [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/**
 * The back page flipped like real paper: turning the sheet over its long edge mirrors it
 * left-right, over its short edge top-bottom (Swift DuplexOverlayInspector scaleEffect).
 */
export function duplexFlipMatrix(edge: DuplexBindingEdge, size: Size): Matrix {
  return edge === 'longEdge' ? [-1, 0, 0, 1, size.width, 0] : [1, 0, 0, -1, 0, size.height];
}

export type DuplexViewMode = 'overlay' | 'difference' | 'backOnly';

export interface CompositeStep {
  readonly layer: 'front' | 'back';
  readonly alpha: number;
  readonly operation: GlobalCompositeOperation;
  readonly matrix: Matrix;
}

export interface CompositeOptions {
  readonly mode: DuplexViewMode;
  /** Back-page opacity 0...1 (ignored in `backOnly`). */
  readonly opacity: number;
  readonly edge: DuplexBindingEdge;
}

const clamp01 = (value: number): number =>
  Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : 0;

/** Draw order for the duplex inspector, in canvas pixels of a `size` canvas. */
export function compositeSteps(options: CompositeOptions, size: Size): CompositeStep[] {
  const back: CompositeStep = {
    layer: 'back',
    alpha: options.mode === 'backOnly' ? 1 : clamp01(options.opacity),
    operation: options.mode === 'difference' ? 'difference' : 'source-over',
    matrix: duplexFlipMatrix(options.edge, size),
  };
  if (options.mode === 'backOnly') return [back];
  return [{ layer: 'front', alpha: 1, operation: 'source-over', matrix: IDENTITY }, back];
}

/** Sizes `canvas` to the bitmap (1:1 device pixels) and draws it. */
export function paintBitmap(canvas: HTMLCanvasElement, bitmap: ImageBitmap): void {
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return;
  ctx.drawImage(bitmap, 0, 0);
}

/** Front and flipped back on one canvas; both bitmaps cover the same page, so their sizes match. */
export function paintDuplex(
  canvas: HTMLCanvasElement,
  front: ImageBitmap,
  back: ImageBitmap,
  options: CompositeOptions,
): void {
  const size: Size = { width: front.width, height: front.height };
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size.width, size.height);
  for (const step of compositeSteps(options, size)) {
    ctx.save();
    ctx.globalAlpha = step.alpha;
    ctx.globalCompositeOperation = step.operation;
    ctx.setTransform(...step.matrix);
    ctx.drawImage(step.layer === 'front' ? front : back, 0, 0, size.width, size.height);
    ctx.restore();
  }
}

/** A client (pointer) position as a page point in PDF points, given the page's on-screen box. */
export function clientToPagePoint(client: Point, box: Rect, page: Size): Point {
  if (!(box.width > 0 && box.height > 0)) return { x: 0, y: 0 };
  return {
    x: ((client.x - box.x) / box.width) * page.width,
    y: ((client.y - box.y) / box.height) * page.height,
  };
}

/** The slot under `point` (edges inclusive), or undefined over bare paper. */
export function slotAtPoint(slots: readonly LayoutSlot[], point: Point): LayoutSlot | undefined {
  return slots.find(
    ({ rect }) =>
      point.x >= rect.x &&
      point.x <= rect.x + rect.width &&
      point.y >= rect.y &&
      point.y <= rect.y + rect.height,
  );
}

type Segment = readonly [Point, Point];

export interface OverlayGeometry {
  readonly slotRects: readonly Rect[];
  readonly safeAreaRects: readonly Rect[];
  readonly cropSegments: readonly Segment[];
  readonly registrationSegments: readonly Segment[];
}

/** Guides in page points, from the same constants the exporters use for the printed marks. */
export function overlayGeometry(
  slots: readonly LayoutSlot[],
  page: Size,
  safeAreaMM: number,
): OverlayGeometry {
  const inset = mmToPoints(Math.max(0, safeAreaMM));
  return {
    slotRects: slots.map((s) => s.rect),
    safeAreaRects: slots.map((s) => insetBy(s.rect, inset, inset)),
    cropSegments: slots.flatMap((s) => cropMarkSegments(s.rect)),
    registrationSegments: registrationMarkSegments(page),
  };
}
