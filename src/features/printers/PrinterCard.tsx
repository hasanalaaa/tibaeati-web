import { Link } from 'wouter';
import { useT } from '@/app/i18n';
import { formatTrimmed } from '@/domain/format';
import { printerManualDuplex, type SavedPrinter } from '@/domain/models/printerState';
import {
  isPrinterProfileId,
  PRINTER_PROFILES,
  printerBrandTitleKey,
  printerSubtitleKey,
  printerTitleKey,
} from '@/domain/printers/profiles';
import { Button, Card, Toggle } from '@/ui';

export interface PrinterCardProps {
  printer: SavedPrinter;
  active: boolean;
  onActivate: () => void;
  onRename: () => void;
  onDelete: () => void;
  onManualDuplex: (manual: boolean) => void;
}

const LINK_CLASS =
  'focus-ring inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-surface-strong px-4 font-semibold text-fg';

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border bg-input px-3 py-2">
      <dt className="text-xs text-fg-muted">{label}</dt>
      <dd dir="ltr" className="text-start text-sm font-bold">
        {value}
      </dd>
    </div>
  );
}

export function PrinterCard({
  printer,
  active,
  onActivate,
  onRename,
  onDelete,
  onManualDuplex,
}: PrinterCardProps) {
  const t = useT();
  const profileId = isPrinterProfileId(printer.profileId) ? printer.profileId : undefined;
  const modelName = profileId ? t(printerTitleKey(profileId)) : printer.profileId;
  const heading = printer.nickname === '' ? modelName : printer.nickname;
  const unit = t('calibration.mm');
  const defaults = profileId ? PRINTER_PROFILES[profileId].calibration : undefined;
  const measured = printer.calibration;

  return (
    <Card className={active ? 'ring-2 ring-accent' : ''} aria-label={heading} role="group">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-lg font-bold break-words">{heading}</h3>
          {printer.nickname === '' ? null : <p className="text-fg-muted">{modelName}</p>}
          {profileId ? (
            <p className="text-sm text-fg-subtle">
              {t(printerBrandTitleKey(PRINTER_PROFILES[profileId].brand))} ·{' '}
              {t(printerSubtitleKey(profileId))}
            </p>
          ) : null}
        </div>
        {active ? (
          <span className="rounded-full bg-accent px-3 py-1 text-xs font-bold text-on-accent">
            {t('printers.active.badge')}
          </span>
        ) : null}
      </div>

      {defaults ? (
        <>
          <h4 className="mt-3 mb-1 text-sm font-semibold text-fg-muted">
            {t('printers.defaults.heading')}
          </h4>
          <dl className="grid grid-cols-3 gap-2">
            <Metric
              label={t('printers.metric.bleed')}
              value={`${formatTrimmed(defaults.bleedMM, 1)} ${unit}`}
            />
            <Metric
              label={t('printers.metric.safeArea')}
              value={`${formatTrimmed(defaults.safeAreaMM, 1)} ${unit}`}
            />
            <Metric
              label={t('printers.metric.backOffsetY')}
              value={`${formatTrimmed(defaults.backOffsetYMM, 1)} ${unit}`}
            />
          </dl>
        </>
      ) : null}

      <p className="mt-3 text-sm" role="status">
        <span className={measured ? 'font-semibold text-success' : 'text-fg-muted'}>
          {measured ? t('printers.calibration.measured') : t('printers.calibration.defaults')}
        </span>
        {measured ? (
          <bdi className="mt-1 block text-fg-muted">
            {t('printers.calibration.values', {
              x: formatTrimmed(measured.xMM, 2),
              y: formatTrimmed(measured.yMM, 2),
              sx: measured.scaleX.toFixed(4),
              sy: measured.scaleY.toFixed(4),
            })}
          </bdi>
        ) : null}
      </p>

      <div className="mt-3">
        <Toggle
          label={t('printers.manualDuplex')}
          checked={printerManualDuplex(printer)}
          onChange={onManualDuplex}
        />
        <p className="text-xs text-fg-subtle">{t('printers.manualDuplex.hint')}</p>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {profileId ? (
          <Link
            href={`/printers/${encodeURIComponent(printer.id)}/calibration`}
            className={LINK_CLASS}
          >
            {t('printers.calibrate')}
          </Link>
        ) : null}
        {active ? null : <Button onClick={onActivate}>{t('printers.setActive')}</Button>}
        <Button variant="secondary" onClick={onRename}>
          {t('printers.rename')}
        </Button>
        <Button variant="secondary" onClick={onDelete}>
          {t('printers.delete')}
        </Button>
      </div>
    </Card>
  );
}
