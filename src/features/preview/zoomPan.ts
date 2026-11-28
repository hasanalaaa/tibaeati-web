import type { Point, Size } from '@/domain/geometry';

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 6;
export const DOUBLE_TAP_ZOOM = 2.6;
export const ZOOM_STEP = 1.4;

export const clampZoom = (scale: number): number =>
  Number.isFinite(scale) ? Math.min(Math.max(scale, MIN_ZOOM), MAX_ZOOM) : MIN_ZOOM;

/** Largest box with the content's aspect ratio that fits the container (never stretched). */
export function fitSize(content: Size, container: Size): Size {
  if (!(content.width > 0 && content.height > 0 && container.width > 0 && container.height > 0)) {
    return { width: 0, height: 0 };
  }
  const k = Math.min(container.width / content.width, container.height / content.height);
  return { width: content.width * k, height: content.height * k };
}

/** Max pan per axis so a content edge never crosses the container edge (PagePreviewInspector). */
export function maxPan(fitted: Size, scale: number, container: Size): Point {
  return {
    x: Math.max(0, (fitted.width * scale - container.width) / 2),
    y: Math.max(0, (fitted.height * scale - container.height) / 2),
  };
}

export function clampPan(offset: Point, fitted: Size, scale: number, container: Size): Point {
  const bound = maxPan(fitted, scale, container);
  return {
    x: Math.min(Math.max(offset.x, -bound.x), bound.x),
    y: Math.min(Math.max(offset.y, -bound.y), bound.y),
  };
}

/** Zoom so that the content point under `anchor` (container centre = origin) stays put. */
export function zoomAbout(
  offset: Point,
  scale: number,
  nextScale: number,
  anchor: Point,
): Point {
  const k = nextScale / scale;
  return { x: anchor.x - (anchor.x - offset.x) * k, y: anchor.y - (anchor.y - offset.y) * k };
}
