// SCAN-EDITOR (plan §5.1-1) and DOCSCAN (§5.5-3): fix what detection got wrong on one page or
// photo. Everything works by taps alone (WCAG 2.5.7): tap a box, tap a corner, tap its new spot, or
// nudge with the arrows. Dragging a corner with the loupe is the faster extra. Coordinates are
// millimetres on the page.
import { useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { Button } from './Button';
import { IconButton } from './IconButton';
import { Sheet } from './Sheet';

type XY = readonly [number, number];
export type Corners = readonly [XY, XY, XY, XY];

export interface EditorBox {
  /** Top-left, top-right, bottom-right, bottom-left in the box's own frame. */
  readonly corners: Corners;
  /** Moved or drawn by the user: cut exactly as drawn, never snapped. */
  readonly edited: boolean;
  /** Index of the detection it started from. */
  readonly source?: number;
}

export type QuadLabelKey =
  | 'cancel'
  | 'apply'
  | 'add'
  | 'delete'
  | 'zoom'
  | 'move'
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'boxes'
  | 'box'
  | 'page'
  | 'corner'
  | 'status.none'
  | 'status.box'
  | 'status.corner';

interface Props {
  readonly open: boolean;
  readonly title: string;
  readonly imageUrl: string;
  readonly widthMM: number;
  readonly heightMM: number;
  readonly boxes: readonly EditorBox[];
  /** One outline that is always selected (DOCSCAN): no adding, deleting or box chips. */
  readonly single?: boolean;
  /** Text for each control; `n` = box number, `c` = corner number, `z` = zoom. */
  readonly label: (key: QuadLabelKey, params?: Readonly<Record<string, number>>) => string;
  readonly onApply: (boxes: readonly EditorBox[]) => void;
  readonly onClose: () => void;
}

const ZOOMS = [1, 2, 4] as const;
const CORNER_STEP_MM = 0.5;
const BOX_STEP_MM = 2;
const LOUPE_PX = 120;
const LOUPE_ZOOM = 3;
const DRAG_START_PX = 4;
/** A new box is a unified card, the most common size. */
const NEW_BOX_MM = { width: 85.6, height: 53.98 };

const points = (c: Corners) => c.map(([x, y]) => `${String(x)},${String(y)}`).join(' ');

/** Inside a convex quad (either winding). */
function contains(c: Corners, [x, y]: XY): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i += 1) {
    const [ax, ay] = c[i] ?? [0, 0];
    const [bx, by] = c[(i + 1) % 4] ?? [0, 0];
    const s = Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
    if (s === 0) continue;
    if (sign !== 0 && s !== sign) return false;
    sign = s;
  }
  return true;
}

function area(c: Corners): number {
  let sum = 0;
  for (let i = 0; i < 4; i += 1) {
    const [x, y] = c[i] ?? [0, 0];
    const [nx, ny] = c[(i + 1) % 4] ?? [0, 0];
    sum += x * ny - nx * y;
  }
  return Math.abs(sum) / 2;
}

function withCorner(c: Corners, index: number, to: XY): Corners {
  const next: [XY, XY, XY, XY] = [c[0], c[1], c[2], c[3]];
  next[index] = to;
  return next;
}

const shifted = ([a, b, c, d]: Corners, dx: number, dy: number): Corners => {
  const s = ([x, y]: XY): XY => [x + dx, y + dy];
  return [s(a), s(b), s(c), s(d)];
};

interface Drag {
  readonly pointer: number;
  readonly corner: number;
  readonly startX: number;
  readonly startY: number;
  moved: boolean;
}

export function QuadEditor(props: Props) {
  const { label: t } = props;
  const { open, widthMM, heightMM, single = false } = props;
  // Mounted only while open: a fresh copy each time, and Cancel simply drops it.
  const [boxes, setBoxes] = useState<readonly EditorBox[]>(props.boxes);
  const [selected, setSelected] = useState<number | undefined>(single ? 0 : undefined);
  const [armed, setArmed] = useState<number>();
  const [zoom, setZoom] = useState<(typeof ZOOMS)[number]>(1);
  const [loupe, setLoupe] = useState<{ x: number; y: number; at: XY; stageW: number }>();
  const stage = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | undefined>(undefined);
  const swallowClick = useRef(false);

  const box = selected === undefined ? undefined : boxes[selected];

  const toMM = (clientX: number, clientY: number): XY => {
    const r = stage.current?.getBoundingClientRect();
    if (!r || r.width === 0) return [0, 0];
    const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v));
    return [
      clamp(((clientX - r.left) / r.width) * widthMM, widthMM),
      clamp(((clientY - r.top) / r.height) * heightMM, heightMM),
    ];
  };

  const update = (index: number, corners: Corners) => {
    setBoxes((all) => all.map((b, i) => (i === index ? { ...b, corners, edited: true } : b)));
  };

  const tapPage = (clientX: number, clientY: number) => {
    const at = toMM(clientX, clientY);
    if (box && selected !== undefined && armed !== undefined) {
      update(selected, withCorner(box.corners, armed, at));
      return;
    }
    // The smallest box under the tap, so a box inside another stays reachable.
    let hit: number | undefined;
    boxes.forEach((b, i) => {
      const best = hit === undefined ? undefined : boxes[hit];
      if (contains(b.corners, at) && (!best || area(b.corners) < area(best.corners))) hit = i;
    });
    setSelected(single ? 0 : hit);
    setArmed(undefined);
  };

  const nudge = (dx: number, dy: number) => {
    if (!box || selected === undefined) return;
    if (armed !== undefined) {
      const [x, y] = box.corners[armed] ?? [0, 0];
      update(
        selected,
        withCorner(box.corners, armed, [x + dx * CORNER_STEP_MM, y + dy * CORNER_STEP_MM]),
      );
    } else {
      update(selected, shifted(box.corners, dx * BOX_STEP_MM, dy * BOX_STEP_MM));
    }
  };

  const addBox = () => {
    const s = scroller.current;
    const r = stage.current?.getBoundingClientRect();
    // Centre of what is on screen, so the new box appears where the user is looking.
    const [cx, cy] =
      s && r && r.width > 0
        ? [
            ((s.scrollLeft + s.clientWidth / 2) / r.width) * widthMM,
            Math.min(heightMM / 2, ((s.scrollTop + s.clientHeight / 2) / r.height) * heightMM),
          ]
        : [widthMM / 2, heightMM / 2];
    const hw = NEW_BOX_MM.width / 2;
    const hh = NEW_BOX_MM.height / 2;
    const corners: Corners = [
      [cx - hw, cy - hh],
      [cx + hw, cy - hh],
      [cx + hw, cy + hh],
      [cx - hw, cy + hh],
    ];
    setBoxes((all) => [...all, { corners, edited: true }]);
    setSelected(boxes.length);
    setArmed(undefined);
  };

  const deleteBox = () => {
    if (selected === undefined) return;
    setBoxes((all) => all.filter((_, i) => i !== selected));
    setSelected(undefined);
    setArmed(undefined);
  };

  const onHandleDown = (event: ReactPointerEvent<HTMLButtonElement>, corner: number) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointer: event.pointerId,
      corner,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    };
  };

  const onHandleMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (d?.pointer !== event.pointerId || !box || selected === undefined) return;
    if (!d.moved && Math.hypot(event.clientX - d.startX, event.clientY - d.startY) < DRAG_START_PX)
      return;
    d.moved = true;
    const at = toMM(event.clientX, event.clientY);
    update(selected, withCorner(box.corners, d.corner, at));
    setLoupe({
      x: event.clientX,
      y: event.clientY,
      at,
      stageW: stage.current?.getBoundingClientRect().width ?? 0,
    });
  };

  const onHandleUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (d?.pointer !== event.pointerId) return;
    drag.current = undefined;
    setLoupe(undefined);
    if (d.moved) {
      // The click that follows a drag must not toggle the corner off again.
      swallowClick.current = true;
      setArmed(d.corner);
    }
  };

  const status =
    box === undefined
      ? t('status.none')
      : armed === undefined
        ? t('status.box', { n: (selected ?? 0) + 1 })
        : t('status.corner', { c: armed + 1, n: (selected ?? 0) + 1 });

  const strokeMM = 0.6 / zoom;
  const arrows = [
    ['left', -1, 0, 'M15 6l-6 6 6 6'],
    ['up', 0, -1, 'M6 15l6-6 6 6'],
    ['down', 0, 1, 'M6 9l6 6 6-6'],
    ['right', 1, 0, 'M9 6l6 6-6 6'],
  ] as const;

  return (
    <Sheet
      open={open}
      onClose={props.onClose}
      title={props.title}
      closeLabel={t('cancel')}
      variant="full"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={props.onClose}>
            {t('cancel')}
          </Button>
          <Button
            onClick={() => {
              props.onApply(boxes);
            }}
          >
            {t('apply')}
          </Button>
        </div>
      }
    >
      <div className="flex h-full min-h-0 flex-col gap-3">
        <p role="status" className="text-sm font-semibold">
          {status}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {single ? null : (
            <>
              <Button variant="secondary" onClick={addBox}>
                {t('add')}
              </Button>
              <Button variant="secondary" disabled={box === undefined} onClick={deleteBox}>
                {t('delete')}
              </Button>
            </>
          )}
          <Button
            variant="ghost"
            onClick={() => {
              setZoom((z) => ZOOMS[(ZOOMS.indexOf(z) + 1) % ZOOMS.length] ?? 1);
            }}
          >
            {t('zoom', { z: zoom })}
          </Button>
          <div dir="ltr" className="flex gap-1" role="group" aria-label={t('move')}>
            {arrows.map(([dir, dx, dy, path]) => (
              <IconButton
                key={dir}
                label={t(dir)}
                disabled={box === undefined}
                onClick={() => {
                  nudge(dx, dy);
                }}
              >
                <svg
                  aria-hidden="true"
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d={path} />
                </svg>
              </IconButton>
            ))}
          </div>
        </div>
        {boxes.length > 0 && !single ? (
          <div className="flex flex-wrap gap-1" role="group" aria-label={t('boxes')}>
            {boxes.map((_, i) => (
              <Button
                key={i}
                variant={i === selected ? 'primary' : 'ghost'}
                aria-pressed={i === selected}
                onClick={() => {
                  setSelected(i === selected ? undefined : i);
                  setArmed(undefined);
                }}
              >
                {t('box', { n: i + 1 })}
              </Button>
            ))}
          </div>
        ) : null}

        <div
          ref={scroller}
          className="min-h-0 flex-1 overflow-auto rounded-md border border-border bg-white"
          style={{ containerType: 'size' }}
        >
          {/* ×1 fits the whole page in view; higher zooms scroll. */}
          <div
            ref={stage}
            className="relative mx-auto"
            style={{
              width: `calc(${String(zoom)} * min(100cqw, 100cqh * ${String(widthMM / heightMM)}))`,
            }}
          >
            <button
              type="button"
              className="block w-full cursor-crosshair"
              aria-label={t('page')}
              onClick={(event) => {
                tapPage(event.clientX, event.clientY);
              }}
            >
              <img
                src={props.imageUrl}
                alt=""
                draggable={false}
                className="block w-full select-none"
              />
              <svg
                viewBox={`0 0 ${String(widthMM)} ${String(heightMM)}`}
                className="absolute inset-0 h-full w-full"
                aria-hidden="true"
              >
                {boxes.map((b, i) => (
                  <polygon
                    key={i}
                    points={points(b.corners)}
                    fill={i === selected ? 'rgb(37 99 235 / 0.18)' : 'rgb(37 99 235 / 0.08)'}
                    stroke={b.edited ? 'rgb(217 119 6)' : 'rgb(37 99 235)'}
                    strokeWidth={i === selected ? strokeMM * 2 : strokeMM}
                  />
                ))}
              </svg>
            </button>
            {box && selected !== undefined
              ? box.corners.map(([x, y], c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={t('corner', { c: c + 1, n: selected + 1 })}
                    aria-pressed={armed === c}
                    className={`absolute flex size-11 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full ${armed === c ? 'bg-accent/30' : ''}`}
                    style={{
                      left: `${String((x / widthMM) * 100)}%`,
                      top: `${String((y / heightMM) * 100)}%`,
                    }}
                    onPointerDown={(event) => {
                      onHandleDown(event, c);
                    }}
                    onPointerMove={onHandleMove}
                    onPointerUp={onHandleUp}
                    onPointerCancel={onHandleUp}
                    onClick={() => {
                      if (swallowClick.current) {
                        swallowClick.current = false;
                        return;
                      }
                      setArmed((a) => (a === c ? undefined : c));
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className={`block size-4 rounded-full border-2 border-white shadow ${armed === c ? 'bg-warning' : 'bg-accent'}`}
                    />
                  </button>
                ))
              : null}
          </div>
        </div>
      </div>
      {loupe && loupe.stageW > 0 ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed z-50 overflow-hidden rounded-full border-2 border-white bg-white shadow-lg"
          style={{
            width: LOUPE_PX,
            height: LOUPE_PX,
            left: loupe.x - LOUPE_PX / 2,
            top: Math.max(8, loupe.y - LOUPE_PX - 40),
            backgroundImage: `url(${props.imageUrl})`,
            backgroundRepeat: 'no-repeat',
            backgroundSize: `${String(loupe.stageW * LOUPE_ZOOM)}px auto`,
            backgroundPosition: `${String(LOUPE_PX / 2 - (loupe.at[0] / widthMM) * loupe.stageW * LOUPE_ZOOM)}px ${String(LOUPE_PX / 2 - (loupe.at[1] / widthMM) * loupe.stageW * LOUPE_ZOOM)}px`,
          }}
        >
          <span className="absolute top-1/2 left-0 h-px w-full bg-danger" />
          <span className="absolute top-0 left-1/2 h-full w-px bg-danger" />
        </div>
      ) : null}
    </Sheet>
  );
}
