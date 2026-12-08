import type { ModeId } from '@/domain/modes';

/**
 * Each print format drawn in millimetres on one shared scale, standing on a ruler, so the tiles
 * compare real sizes: an A4 sheet really is taller than the tile, a 3 x 4 cm photo really is small.
 */
export type FormatId = ModeId | 'scanned';

const PX_PER_MM = 0.85;
const VIEW_W = 200;
const VIEW_H = 140;
const FLOOR = 126;

interface Box {
  readonly x: number;
  readonly w: number;
  readonly h: number;
  readonly r?: number;
}

const BOXES: Readonly<Record<FormatId, readonly Box[]>> = {
  unifiedOnly: [{ x: 4, w: 85.6, h: 53.98, r: 3.18 }],
  housingOnly: [{ x: 4, w: 90, h: 60, r: 3 }],
  mixed: [
    { x: 4, w: 85.6, h: 53.98, r: 3.18 },
    { x: 96, w: 90, h: 60, r: 3 },
  ],
  personalPhotos: [
    { x: 4, w: 30, h: 40 },
    { x: 38, w: 30, h: 40 },
    { x: 72, w: 30, h: 40 },
  ],
  passport: [
    { x: 4, w: 88, h: 125, r: 4 },
    { x: 92, w: 88, h: 125, r: 4 },
  ],
  documents: [{ x: 4, w: 210, h: 297 }],
  scanned: [{ x: 4, w: 210, h: 297 }],
};

function Ruler() {
  const ticks = [];
  for (let mm = 0; mm <= VIEW_W; mm += 10) {
    const long = mm % 50 === 0;
    ticks.push(
      <line key={mm} x1={mm + 0.5} x2={mm + 0.5} y1={FLOOR + 2} y2={FLOOR + (long ? 12 : 6)} />,
    );
  }
  return (
    <g className="stroke-fg-subtle/70" strokeWidth={1} vectorEffect="non-scaling-stroke">
      <line x1={0} x2={VIEW_W} y1={FLOOR + 2} y2={FLOOR + 2} />
      {ticks}
    </g>
  );
}

function Details({ format, box, index }: { format: FormatId; box: Box; index: number }) {
  const top = FLOOR - box.h;
  if (format === 'personalPhotos') {
    const cx = box.x + box.w / 2;
    const half = box.w / 2 - 5;
    return (
      <g className="fill-accent/35">
        <circle cx={cx} cy={top + 15} r={7} />
        <path d={`M${box.x + 5} ${FLOOR} q0 -14 ${half} -14 q${half} 0 ${half} 14z`} />
      </g>
    );
  }
  if (format === 'documents' || format === 'scanned') {
    const lines = [20, 32, 44, 56, 68, 80, 92, 104];
    return (
      <g className="fill-accent/25">
        {lines.map((y, i) => (
          <rect key={y} x={box.x + 18} y={y} width={i % 3 === 2 ? 110 : 170} height={4} rx={2} />
        ))}
        {format === 'scanned' ? (
          <rect x={box.x} y={60} width={box.w} height={2.5} className="fill-reg-cyan" />
        ) : null}
      </g>
    );
  }
  if (format === 'passport') {
    return index === 0 ? (
      <line
        x1={box.x + box.w}
        x2={box.x + box.w}
        y1={top + 4}
        y2={FLOOR - 4}
        className="stroke-accent"
        strokeWidth={1}
        vectorEffect="non-scaling-stroke"
      />
    ) : null;
  }
  // Cards: an abstract block and two bars. Generic on purpose: no document artwork.
  return (
    <g className="fill-accent/25">
      <rect x={box.x + 7} y={top + 8} width={box.w * 0.26} height={box.h * 0.42} rx={2} />
      <rect x={box.x + box.w * 0.4} y={top + 12} width={box.w * 0.5} height={4} rx={2} />
      <rect x={box.x + box.w * 0.4} y={top + 22} width={box.w * 0.36} height={4} rx={2} />
    </g>
  );
}

export function FormatGlyph({ format }: { format: FormatId }) {
  const tall = format === 'documents' || format === 'scanned';
  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      width={VIEW_W * PX_PER_MM}
      height={VIEW_H * PX_PER_MM}
      className={`block h-auto max-w-full rtl:-scale-x-100 ${tall ? 'sheet-fade' : ''}`}
    >
      {BOXES[format].map((box, i) => (
        <g key={i}>
          <rect
            x={box.x}
            y={FLOOR - box.h}
            width={box.w}
            height={box.h}
            rx={box.r ?? 1}
            className="fill-surface-strong stroke-accent"
            strokeWidth={1.25}
            vectorEffect="non-scaling-stroke"
          />
          <Details format={format} box={box} index={i} />
        </g>
      ))}
      <Ruler />
    </svg>
  );
}

/** Nominal sizes in millimetres for the monospace spec line. */
export const FORMAT_SPEC: Readonly<Record<FormatId, string>> = {
  unifiedOnly: '85.60 × 53.98',
  housingOnly: '90 × 60',
  mixed: 'ID-1 + 90 × 60',
  personalPhotos: '30 × 40',
  passport: '125 × 88',
  documents: '210 × 297',
  scanned: '210 × 297',
};
