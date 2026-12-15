import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { useT } from '@/app/i18n';
import { formatFixed } from '@/domain/format';
import { normalizePlacement } from '@/domain/models/cardImagePlacement';
import type { CardImagePlacement } from '@/domain/models/cardImagePlacement';
import { Button, Sheet, Slider } from '@/ui';
import { CardPreview } from './CardViews';
import {
  HISTORY_LIMIT_ADJUST,
  NUDGE_STEP,
  NUDGE_STEP_COARSE,
  centre,
  fullReset,
  samePlacement,
  smartFit,
} from './model/placementMath';
import type { ImageDims } from './model/placementMath';

// ImageAdjustmentView constants (docs/parity/S3-editor.md §3.6).
const MIN_SCALE = 1;
const MAX_SCALE = 2.5;
const MAX_OFFSET = 0.9;
const RUBBER = 0.55;

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
const rubber = (v: number, lo: number, hi: number) =>
  v < lo ? lo - (lo - v) * RUBBER : v > hi ? hi + (v - hi) * RUBBER : v;

/** Committed placement: the adjust screen's own limits, then the model's normalisation. */
const bounded = (p: CardImagePlacement): CardImagePlacement =>
  normalizePlacement({
    scale: clamp(p.scale, MIN_SCALE, MAX_SCALE),
    offsetX: clamp(p.offsetX, -MAX_OFFSET, MAX_OFFSET),
    offsetY: clamp(p.offsetY, -MAX_OFFSET, MAX_OFFSET),
  });

interface Gesture {
  readonly pointers: Map<number, { x: number; y: number }>;
  startCentre: { x: number; y: number };
  startDistance: number;
  dx: number;
  dy: number;
  pinch: number;
}

const centreOf = (pts: Iterable<{ x: number; y: number }>) => {
  const list = [...pts];
  const n = Math.max(list.length, 1);
  return {
    x: list.reduce((s, p) => s + p.x, 0) / n,
    y: list.reduce((s, p) => s + p.y, 0) / n,
  };
};
const spread = (pts: Iterable<{ x: number; y: number }>) => {
  const [a, b] = [...pts];
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
};

export function AdjustSheet({
  open,
  title,
  fileName,
  dims,
  aspect,
  placement,
  quarterTurns,
  onChange,
  onEnhance,
  onClose,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly fileName: string | undefined;
  readonly dims: ImageDims | undefined;
  readonly aspect: number;
  readonly placement: CardImagePlacement;
  readonly quarterTurns: number;
  readonly onChange: (placement: CardImagePlacement) => void;
  /** Opens the enhancement sheet for this side (S3 §1.10). */
  readonly onEnhance?: () => void;
  readonly onClose: () => void;
}) {
  const t = useT();
  const stage = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | undefined>(undefined);
  // Live gesture deltas in card fractions, so rendering needs no DOM measurements.
  const [live, setLive] = useState({ dx: 0, dy: 0, pinch: 1 });
  const [undo, setUndo] = useState<readonly CardImagePlacement[]>([]);
  const [redo, setRedo] = useState<readonly CardImagePlacement[]>([]);
  const [showGrid, setShowGrid] = useState(true);
  const [showCentre, setShowCentre] = useState(true);
  const sliderOrigin = useRef<CardImagePlacement | undefined>(undefined);

  /** registerUndo: ignore no-op commits, keep the last 50, clear redo. */
  const commit = (next: CardImagePlacement, before: CardImagePlacement = placement) => {
    const value = bounded(next);
    const prev = bounded(before);
    if (!samePlacement(value, bounded(placement))) onChange(value);
    if (samePlacement(value, prev)) return;
    setUndo((u) => [...u, prev].slice(-HISTORY_LIMIT_ADJUST));
    setRedo([]);
  };

  const stepHistory = (from: 'undo' | 'redo') => {
    const stack = from === 'undo' ? undo : redo;
    const target = stack.at(-1);
    if (!target) return;
    (from === 'undo' ? setUndo : setRedo)(stack.slice(0, -1));
    (from === 'undo' ? setRedo : setUndo)((s) => [...s, placement]);
    onChange(target);
  };

  // Wheel and trackpad pinch zoom; React wheel listeners are passive, so attach natively.
  useEffect(() => {
    const el = stage.current;
    if (!open || !el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const p = placement;
      if (event.ctrlKey || event.metaKey || Math.abs(event.deltaY) >= Math.abs(event.deltaX)) {
        commit({ ...p, scale: p.scale * Math.exp(-event.deltaY * 0.01) });
      } else {
        commit({ ...p, offsetX: p.offsetX - event.deltaX / el.clientWidth });
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- commit is rebuilt with placement
  }, [open, placement]);

  const down = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const g = gesture.current ?? {
      pointers: new Map(),
      startCentre: { x: 0, y: 0 },
      startDistance: 0,
      dx: 0,
      dy: 0,
      pinch: 1,
    };
    g.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    // Re-anchor on every finger change so adding a second finger does not jump.
    g.startCentre = centreOf(g.pointers.values());
    g.startDistance = spread(g.pointers.values());
    g.dx = live.dx;
    g.dy = live.dy;
    g.pinch = live.pinch;
    gesture.current = g;
  };

  const move = (event: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g?.pointers.has(event.pointerId)) return;
    g.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const c = centreOf(g.pointers.values());
    const d = spread(g.pointers.values());
    const box = event.currentTarget.getBoundingClientRect();
    if (!(box.width > 0 && box.height > 0)) return;
    setLive({
      dx: g.dx + (c.x - g.startCentre.x) / box.width,
      dy: g.dy + (c.y - g.startCentre.y) / box.height,
      pinch: g.startDistance > 0 && d > 0 ? g.pinch * (d / g.startDistance) : g.pinch,
    });
  };

  const up = (event: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g) return;
    g.pointers.delete(event.pointerId);
    if (g.pointers.size > 0) {
      g.startCentre = centreOf(g.pointers.values());
      g.startDistance = spread(g.pointers.values());
      g.dx = live.dx;
      g.dy = live.dy;
      g.pinch = live.pinch;
      return;
    }
    gesture.current = undefined;
    commit({
      scale: placement.scale * live.pinch,
      offsetX: placement.offsetX + live.dx,
      offsetY: placement.offsetY + live.dy,
    });
    setLive({ dx: 0, dy: 0, pinch: 1 });
  };

  const nudge = (dx: number, dy: number) => {
    const p = placement;
    commit({ ...p, offsetX: p.offsetX + dx, offsetY: p.offsetY + dy });
  };

  // Arrow keys move the way they point, in every language (PLAN D16).
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? NUDGE_STEP_COARSE : NUDGE_STEP;
    const p = placement;
    const actions: Record<string, () => void> = {
      ArrowLeft: () => {
        nudge(-step, 0);
      },
      ArrowRight: () => {
        nudge(step, 0);
      },
      ArrowUp: () => {
        nudge(0, -step);
      },
      ArrowDown: () => {
        nudge(0, step);
      },
      '+': () => {
        commit({ ...p, scale: p.scale + 0.05 });
      },
      '=': () => {
        commit({ ...p, scale: p.scale + 0.05 });
      },
      '-': () => {
        commit({ ...p, scale: p.scale - 0.05 });
      },
      '0': () => {
        commit(centre(p));
      },
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };

  const shown: CardImagePlacement = {
    scale: rubber(placement.scale * live.pinch, MIN_SCALE, MAX_SCALE),
    offsetX: rubber(placement.offsetX + live.dx, -MAX_OFFSET, MAX_OFFSET),
    offsetY: rubber(placement.offsetY + live.dy, -MAX_OFFSET, MAX_OFFSET),
  };

  const arrow = (label: string, path: string, onClick: () => void) => (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="focus-ring flex size-13 items-center justify-center rounded-full border border-border bg-surface-strong hover:bg-accent-soft"
    >
      <svg
        viewBox="0 0 24 24"
        className="size-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        aria-hidden="true"
      >
        <path d={path} />
      </svg>
    </button>
  );

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      closeLabel={t('editor.adjust.close')}
      variant="full"
    >
      <div className="mx-auto max-w-3xl space-y-5 pb-6">
        <header>
          <h2 className="text-xl font-bold">{t('adjust.title')}</h2>
          <p className="text-fg-muted">{t('adjust.subtitle')}</p>
        </header>

        <section className="space-y-2">
          <p className="text-sm text-fg-muted">{t('adjust.dragHint')}</p>
          {/* A drag/pinch canvas is a custom widget: it takes focus and handles its own keys. */}
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- custom widget */}
          <div
            ref={stage}
            role="application"
            aria-label={t('adjust.dragHint')}
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- focusable custom widget
            tabIndex={0}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            onKeyDown={keys}
            className="focus-ring cursor-grab touch-none select-none active:cursor-grabbing"
          >
            <CardPreview
              fileName={fileName}
              dims={dims}
              placement={shown}
              quarterTurns={quarterTurns}
              aspect={aspect}
            >
              {showGrid ? (
                <svg
                  className="pointer-events-none absolute inset-0 size-full"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <g stroke="rgb(255 255 255 / 0.35)" strokeWidth="1" strokeDasharray="5 5">
                    {[25, 50, 75].map((v) => (
                      <g key={v}>
                        <line x1={v} y1="0" x2={v} y2="100" vectorEffect="non-scaling-stroke" />
                        <line x1="0" y1={v} x2="100" y2={v} vectorEffect="non-scaling-stroke" />
                      </g>
                    ))}
                  </g>
                </svg>
              ) : null}
              {showCentre ? (
                <svg
                  className="pointer-events-none absolute inset-0 size-full text-accent"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <g
                    stroke="currentColor"
                    strokeOpacity="0.75"
                    strokeWidth="1.2"
                    strokeDasharray="8 4"
                  >
                    <line x1="50" y1="0" x2="50" y2="100" vectorEffect="non-scaling-stroke" />
                    <line x1="0" y1="50" x2="100" y2="50" vectorEffect="non-scaling-stroke" />
                  </g>
                </svg>
              ) : null}
            </CardPreview>
          </div>
        </section>

        <section className="flex gap-2">
          <Button
            variant="secondary"
            className="flex-1"
            disabled={undo.length === 0}
            onClick={() => {
              stepHistory('undo');
            }}
          >
            {t('adjust.undo')}
          </Button>
          <Button
            variant="secondary"
            className="flex-1"
            disabled={redo.length === 0}
            onClick={() => {
              stepHistory('redo');
            }}
          >
            {t('adjust.redo')}
          </Button>
        </section>

        <section className="space-y-3 rounded-2xl border border-border p-4">
          <Slider
            label={t('adjust.zoom')}
            value={placement.scale}
            min={MIN_SCALE}
            max={MAX_SCALE}
            step={0.01}
            valueText={t('adjust.zoomValue', { scale: formatFixed(placement.scale, 2) })}
            onChangeStart={() => {
              sliderOrigin.current = placement;
            }}
            onChange={(scale) => {
              onChange(bounded({ ...placement, scale }));
            }}
            onChangeEnd={() => {
              const before = sliderOrigin.current;
              sliderOrigin.current = undefined;
              if (before) commit(placement, before);
            }}
          />
          <p className="text-sm text-fg-muted" aria-live="polite">
            {t('adjust.zoomValue', { scale: formatFixed(placement.scale, 2) })}
          </p>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['adjust.showGrid', showGrid, setShowGrid],
                ['adjust.showCenter', showCentre, setShowCentre],
              ] as const
            ).map(([key, on, set]) => (
              <button
                key={key}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  set(!on);
                }}
                className={`focus-ring min-h-11 rounded-full border px-4 text-sm font-semibold ${on ? 'border-accent bg-accent-soft text-accent' : 'border-border'}`}
              >
                {t(key)}
              </button>
            ))}
          </div>
        </section>

        <section className="space-y-3 rounded-2xl border border-border p-4">
          <h3 className="font-semibold">{t('adjust.precision')}</h3>
          <div dir="ltr" className="mx-auto grid w-fit grid-cols-3 gap-2">
            <span />
            {arrow(t('adjust.nudge.up'), 'M12 19V5m-6 6 6-6 6 6', () => {
              nudge(0, -NUDGE_STEP);
            })}
            <span />
            {arrow(t('adjust.nudge.left'), 'M19 12H5m6-6-6 6 6 6', () => {
              nudge(-NUDGE_STEP, 0);
            })}
            {arrow(
              t('adjust.nudge.centre'),
              'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v4m0 12v4M2 12h4m12 0h4',
              () => {
                commit(centre(placement));
              },
            )}
            {arrow(t('adjust.nudge.right'), 'M5 12h14m-6-6 6 6-6 6', () => {
              nudge(NUDGE_STEP, 0);
            })}
            <span />
            {arrow(t('adjust.nudge.down'), 'M12 5v14m-6-6 6 6 6-6', () => {
              nudge(0, NUDGE_STEP);
            })}
            <span />
          </div>
          <p className="text-center text-sm text-fg-muted" dir="ltr">
            {t('adjust.offsetValue', {
              x: Math.round(placement.offsetX * 100),
              y: Math.round(placement.offsetY * 100),
            })}
          </p>
        </section>

        <section className="flex gap-2">
          <Button
            variant="secondary"
            className="flex-1"
            onClick={() => {
              commit(smartFit(placement));
            }}
          >
            {t('adjust.smartFit')}
          </Button>
          <Button
            variant="secondary"
            className="flex-1"
            onClick={() => {
              commit(fullReset());
            }}
          >
            {t('adjust.reset')}
          </Button>
          {onEnhance ? (
            <Button variant="secondary" className="flex-1" onClick={onEnhance}>
              {t('adjust.enhance')}
            </Button>
          ) : null}
        </section>
      </div>
    </Sheet>
  );
}
