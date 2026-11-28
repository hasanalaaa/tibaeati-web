import { useT } from '@/app/i18n';

const SIZE = 140;
const HALF = SIZE / 2;
const REACH = 52;

/**
 * Magnified picture of the back-page shift: the cross is the nominal centre (front mark), the dot is
 * where the back lands. +X is right and +Y is down, the same directions as the sheet.
 */
export function OffsetDiagram({ xMM, yMM }: { xMM: number; yMM: number }) {
  const t = useT();
  const k = REACH / Math.max(1, Math.abs(xMM), Math.abs(yMM));
  const dotX = HALF + xMM * k;
  const dotY = HALF + yMM * k;
  return (
    <div className="flex items-center gap-4">
      <svg
        role="img"
        aria-label={t('calibration.preview.diagram')}
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        className="size-36 shrink-0 rounded-md border border-border bg-input"
      >
        <path
          d={`M${HALF} 8V${SIZE - 8}M8 ${HALF}H${SIZE - 8}`}
          className="stroke-fg-subtle"
          fill="none"
          strokeWidth="1.5"
          strokeDasharray="4 3"
        />
        <path
          d={`M${HALF} ${HALF}L${dotX} ${dotY}`}
          className="stroke-accent"
          fill="none"
          strokeWidth="2"
        />
        <circle cx={dotX} cy={dotY} r="6" className="fill-accent" />
        <circle cx={HALF} cy={HALF} r="3" className="fill-fg" />
      </svg>
      <ul className="m-0 list-none space-y-1 p-0 text-sm text-fg-muted">
        <li className="flex items-center gap-2">
          <span aria-hidden="true" className="inline-block size-3 rounded-full bg-fg" />
          {t('calibration.preview.front')}
        </li>
        <li className="flex items-center gap-2">
          <span aria-hidden="true" className="inline-block size-3 rounded-full bg-accent" />
          {t('calibration.preview.back')}
        </li>
      </ul>
    </div>
  );
}
