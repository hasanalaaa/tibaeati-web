import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { useT } from '@/app/i18n';
import type { Point, Size } from '@/domain/geometry';
import { IconButton } from '@/ui';
import {
  DOUBLE_TAP_ZOOM,
  MAX_ZOOM,
  MIN_ZOOM,
  ZOOM_STEP,
  clampPan,
  clampZoom,
  fitSize,
  zoomAbout,
} from './zoomPan';

interface View {
  readonly scale: number;
  readonly offset: Point;
}
const HOME: View = { scale: MIN_ZOOM, offset: { x: 0, y: 0 } };
const TAP_SLOP_PX = 6;
const PAN_KEY_PX = 60;

export interface ZoomStageProps {
  /** Page size (any unit): the content is fitted to the stage at this aspect ratio. */
  readonly content: Size;
  readonly children: ReactNode;
  /** A tap (not a drag) on the content, as 0...1 of its width and height. */
  readonly onTap?: (unit: Point) => void;
}

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

function Glyph({ d }: { d: string }) {
  return (
    <svg
      aria-hidden="true"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
    >
      <path d={d} />
    </svg>
  );
}

/**
 * Zoom (buttons, wheel, pinch, double tap, keyboard) and pan (drag, arrows) around a fixed-aspect
 * page. Pan is bounded so empty space never scrolls into view; the page is never stretched.
 */
export function ZoomStage({ content, children, onTap }: ZoomStageProps) {
  const t = useT();
  const stage = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const [container, setContainer] = useState<Size>({ width: 0, height: 0 });
  const [view, setView] = useState<View>(HOME);
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<{
    start: Point;
    moved: boolean;
    pinchBase?: { d: number; scale: number };
  }>({ start: { x: 0, y: 0 }, moved: false });

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setContainer({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, []);

  const fitted = fitSize(content, container);
  const offset = clampPan(view.offset, fitted, view.scale, container);

  const zoomTo = useCallback(
    (next: number, anchor: Point = { x: 0, y: 0 }) => {
      setView((v) => {
        const scale = clampZoom(next);
        if (scale === MIN_ZOOM) return HOME;
        return {
          scale,
          offset: clampPan(zoomAbout(v.offset, v.scale, scale, anchor), fitted, scale, container),
        };
      });
    },
    [container, fitted],
  );

  // Wheel must be non-passive to stop the page behind the stage from scrolling.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const box = el.getBoundingClientRect();
      const anchor = {
        x: event.clientX - (box.left + box.width / 2),
        y: event.clientY - (box.top + box.height / 2),
      };
      zoomTo(view.scale * Math.exp(-event.deltaY * 0.0022), anchor);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
    };
  }, [view.scale, zoomTo]);

  const down = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if ((event.target as HTMLElement).closest('button')) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, point);
    if (pointers.current.size === 1) gesture.current = { start: point, moved: false };
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      if (a && b)
        gesture.current = {
          ...gesture.current,
          moved: true,
          pinchBase: { d: distance(a, b), scale: view.scale },
        };
    }
  };

  const move = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const previous = pointers.current.get(event.pointerId);
    if (!previous) return;
    const point = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, point);
    const { pinchBase } = gesture.current;
    if (pointers.current.size === 2 && pinchBase) {
      const [a, b] = [...pointers.current.values()];
      if (a && b && pinchBase.d > 0) zoomTo(pinchBase.scale * (distance(a, b) / pinchBase.d));
      return;
    }
    if (distance(point, gesture.current.start) > TAP_SLOP_PX) gesture.current.moved = true;
    if (view.scale > MIN_ZOOM && gesture.current.moved) {
      const dx = point.x - previous.x;
      const dy = point.y - previous.y;
      setView((v) => ({
        scale: v.scale,
        offset: clampPan({ x: v.offset.x + dx, y: v.offset.y + dy }, fitted, v.scale, container),
      }));
    }
  };

  const up = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const wasSingle = pointers.current.size === 1;
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) delete gesture.current.pinchBase;
    if (wasSingle && !gesture.current.moved && onTap && page.current) {
      const box = page.current.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) {
        const x = (event.clientX - box.left) / box.width;
        const y = (event.clientY - box.top) / box.height;
        if (x >= 0 && x <= 1 && y >= 0 && y <= 1) onTap({ x, y });
      }
    }
  };

  const toggle = (): void => {
    if (view.scale > MIN_ZOOM) setView(HOME);
    else zoomTo(DOUBLE_TAP_ZOOM);
  };

  const pan = (dx: number, dy: number): void => {
    setView((v) => ({
      scale: v.scale,
      offset: clampPan({ x: v.offset.x + dx, y: v.offset.y + dy }, fitted, v.scale, container),
    }));
  };

  const key = (event: KeyboardEvent<HTMLDivElement>): void => {
    const handled = ['+', '=', '-', '_', '0', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
    if (!handled.includes(event.key)) return;
    event.preventDefault();
    if (event.key === '+' || event.key === '=') zoomTo(view.scale * ZOOM_STEP);
    else if (event.key === '-' || event.key === '_') zoomTo(view.scale / ZOOM_STEP);
    else if (event.key === '0') setView(HOME);
    else if (event.key === 'ArrowLeft') pan(PAN_KEY_PX, 0);
    else if (event.key === 'ArrowRight') pan(-PAN_KEY_PX, 0);
    else if (event.key === 'ArrowUp') pan(0, PAN_KEY_PX);
    else pan(0, -PAN_KEY_PX);
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* A pan/zoom canvas is a custom widget: it takes focus and handles its own keys. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- custom widget */}
      <div
        ref={stage}
        role="application"
        aria-label={t('inspector.stage')}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- focusable custom widget
        tabIndex={0}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onDoubleClick={toggle}
        onKeyDown={key}
        className="focus-ring relative flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden bg-input select-none"
      >
        <div
          ref={page}
          className="relative shrink-0 bg-white shadow-lg ring-1 ring-black/10"
          style={{
            width: fitted.width,
            height: fitted.height,
            transform: `translate(${offset.x}px, ${offset.y}px) scale(${view.scale})`,
            transformOrigin: 'center',
          }}
        >
          {children}
        </div>
        {view.scale === MIN_ZOOM ? (
          <p className="pointer-events-none absolute inset-x-0 bottom-3 mx-auto w-fit max-w-[90%] rounded-full bg-chrome px-3 py-1 text-center text-xs text-fg-muted shadow-sm">
            {t('inspector.hint')}
          </p>
        ) : null}
      </div>
      <div className="absolute end-3 top-3 flex flex-col items-center gap-1 rounded-lg bg-chrome p-1 shadow-md backdrop-blur-md">
        <IconButton
          label={t('inspector.zoomIn')}
          disabled={view.scale >= MAX_ZOOM}
          onClick={() => {
            zoomTo(view.scale * ZOOM_STEP);
          }}
        >
          <Glyph d="M12 5v14M5 12h14" />
        </IconButton>
        <span className="text-xs font-semibold text-fg-muted tabular-nums" aria-live="polite">
          {t('inspector.zoomLevel', { percent: Math.round(view.scale * 100) })}
        </span>
        <IconButton
          label={t('inspector.zoomOut')}
          disabled={view.scale <= MIN_ZOOM}
          onClick={() => {
            zoomTo(view.scale / ZOOM_STEP);
          }}
        >
          <Glyph d="M5 12h14" />
        </IconButton>
        <IconButton
          label={t('inspector.zoomReset')}
          disabled={view.scale === MIN_ZOOM}
          onClick={() => {
            setView(HOME);
          }}
        >
          <Glyph d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
        </IconButton>
      </div>
    </div>
  );
}
