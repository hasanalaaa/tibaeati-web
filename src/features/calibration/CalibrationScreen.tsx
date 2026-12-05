import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useT } from '@/app/i18n';
import type { MessageKey } from '@/app/i18n';
import { safeFileNameComponent } from '@/domain/fileName';
import { formatTrimmed } from '@/domain/format';
import type { SavedPrinter } from '@/domain/models/printerState';
import {
  PAPER_SIZES,
  PAPER_SIZE_IDS,
  defaultProjectSettings,
} from '@/domain/models/projectSettings';
import type { PaperSizeOption } from '@/domain/models/projectSettings';
import {
  applyPrinterProfile,
  isPrinterProfileId,
  PRINTER_PROFILES,
  printerTitleKey,
  type PrinterProfileId,
} from '@/domain/printers/profiles';
import { storage } from '@/services/storage';
import { Button, Card, EmptyState, Screen, SelectField, TextField, useToast } from '@/ui';
import { OffsetDiagram } from './OffsetDiagram';
import { PrintableAreaForm } from './PrintableAreaForm';
import { ToneStripForm } from './ToneStripForm';
import {
  applyReading,
  clampScale,
  OFFSET_LIMIT_MM,
  parseDecimal,
  REFERENCE_HEIGHT_MM,
  REFERENCE_WIDTH_MM,
  scaleFromMeasured,
  validateCalibration,
} from './readings';
import { printPdf, saveFile } from '@/services/print';
import { useSavedPrinter } from './useSavedPrinter';

const scaleText = (value: number): string => value.toFixed(4);

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="mb-3">
      <h2 className="mb-3 text-base font-bold">{title}</h2>
      {children}
    </Card>
  );
}

function DirectionToggle({
  label,
  startLabel,
  endLabel,
  isEnd,
  onChange,
}: {
  label: string;
  startLabel: string;
  endLabel: string;
  isEnd: boolean;
  onChange: (isEnd: boolean) => void;
}) {
  // Physical directions on the sheet: never mirrored by the UI language.
  return (
    <div role="group" aria-label={label} dir="ltr" className="grid grid-cols-2 gap-2">
      {[
        { end: false, text: startLabel },
        { end: true, text: endLabel },
      ].map((option) => (
        <Button
          key={option.text}
          variant={isEnd === option.end ? 'primary' : 'secondary'}
          aria-pressed={isEnd === option.end}
          onClick={() => {
            onChange(option.end);
          }}
        >
          {option.text}
        </Button>
      ))}
    </div>
  );
}

function CalibrationForm({
  printer,
  profileId,
}: {
  printer: SavedPrinter;
  profileId: PrinterProfileId;
}) {
  const t = useT();
  const toast = useToast();
  const defaults = PRINTER_PROFILES[profileId].calibration;
  const saved = printer.calibration;

  const [x, setX] = useState(saved?.xMM ?? defaults.backOffsetXMM);
  const [y, setY] = useState(saved?.yMM ?? defaults.backOffsetYMM);
  const [scaleX, setScaleX] = useState(scaleText(clampScale(saved?.scaleX ?? defaults.backScaleX)));
  const [scaleY, setScaleY] = useState(scaleText(clampScale(saved?.scaleY ?? defaults.backScaleY)));
  const [horizontal, setHorizontal] = useState('0');
  const [vertical, setVertical] = useState('0');
  const [isRight, setIsRight] = useState(true);
  const [isDown, setIsDown] = useState(true);
  const [reverse, setReverse] = useState(false);
  const [measuredWidth, setMeasuredWidth] = useState(REFERENCE_WIDTH_MM.toFixed(2));
  const [measuredHeight, setMeasuredHeight] = useState(REFERENCE_HEIGHT_MM.toFixed(2));
  const [notice, setNotice] = useState<{ kind: 'status' | 'alert'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<Blob | null>(null);
  // CAL-PAPER: lay the sheet out for the paper in the printer, or the printer scales it to fit.
  const [paper, setPaper] = useState<PaperSizeOption>('a4');

  const modelName = t(printerTitleKey(profileId));
  const printerName = printer.nickname === '' ? modelName : `${printer.nickname} · ${modelName}`;

  const inRange = (v: number): boolean => v >= 0 && v <= OFFSET_LIMIT_MM;
  const offsetError = (v: number | undefined) =>
    v === undefined
      ? 'calibration.input.invalid'
      : inRange(v)
        ? undefined
        : 'calibration.outOfRange';
  const hValue = parseDecimal(horizontal);
  const vValue = parseDecimal(vertical);
  const sxValue = parseDecimal(scaleX);
  const syValue = parseDecimal(scaleY);
  const hError = offsetError(hValue);
  const vError = offsetError(vValue);
  const sxError = sxValue === undefined ? 'calibration.input.invalid' : undefined;
  const syError = syValue === undefined ? 'calibration.input.invalid' : undefined;
  const inputsOk = !hError && !vError && !sxError && !syError;

  const scales = {
    x: clampScale(sxValue ?? 1),
    y: clampScale(syValue ?? 1),
  };
  const after =
    hValue !== undefined && vValue !== undefined && inRange(hValue) && inRange(vValue)
      ? applyReading(
          { x, y },
          { horizontalMM: hValue, verticalMM: vValue, isRight, isDown, reverse },
        )
      : { x, y };

  const errorProp = (key: MessageKey | undefined): { error?: string } =>
    key ? { error: t(key) } : {};

  function normalizeScale(text: string, set: (value: string) => void): void {
    const parsed = parseDecimal(text);
    if (parsed !== undefined) set(scaleText(clampScale(parsed)));
  }

  function calculateScale(): void {
    const w = parseDecimal(measuredWidth);
    const h = parseDecimal(measuredHeight);
    const fromWidth =
      w === undefined ? undefined : scaleFromMeasured(scales.x, REFERENCE_WIDTH_MM, w);
    const fromHeight =
      h === undefined ? undefined : scaleFromMeasured(scales.y, REFERENCE_HEIGHT_MM, h);
    if (!fromWidth || !fromHeight) {
      setNotice({ kind: 'alert', text: t('calibration.input.invalid') });
      return;
    }
    if (fromWidth.scaled || fromHeight.scaled) {
      setNotice({ kind: 'alert', text: t('calibration.scaledPrint') });
      return;
    }
    setScaleX(scaleText(fromWidth.value));
    setScaleY(scaleText(fromHeight.value));
    setNotice(null);
  }

  async function createSheet(): Promise<void> {
    setBusy(true);
    setNotice(null);
    try {
      const settings = {
        ...applyPrinterProfile(defaultProjectSettings(), profileId),
        backOffsetXMM: x,
        backOffsetYMM: y,
        backScaleX: scales.x,
        backScaleY: scales.y,
        paperSize: paper,
      };
      const { exportCalibrationSheetPdf } = await import('@/services/pdf');
      const blob = await exportCalibrationSheetPdf(settings, modelName, {
        // Only the sheet's own keys (CALIBRATION_SHEET_KEYS, duplexEdge.*) reach this; unknown keys print as-is.
        translate: (key) => t(key as MessageKey),
      });
      setSheet(blob);
      await saveFile(
        blob,
        `tibaeati-calibration-${safeFileNameComponent(modelName, 'Printer')}.pdf`,
      );
      setNotice({ kind: 'status', text: t('calibration.sheet.done') });
    } catch {
      setNotice({ kind: 'alert', text: t('calibration.sheet.error') });
    } finally {
      setBusy(false);
    }
  }

  async function apply(): Promise<void> {
    if (!inputsOk) return;
    const accepted = validateCalibration({
      x: after.x,
      y: after.y,
      scaleX: scales.x,
      scaleY: scales.y,
    });
    if (!accepted) {
      setNotice({ kind: 'alert', text: t('calibration.outOfRange') });
      return;
    }
    try {
      await storage().printers.setCalibration(printer.id, accepted);
      await storage().journal.recordCalibration(profileId);
    } catch {
      setNotice({ kind: 'alert', text: t('calibration.saveError') });
      return;
    }
    setX(accepted.xMM);
    setY(accepted.yMM);
    setScaleX(scaleText(accepted.scaleX));
    setScaleY(scaleText(accepted.scaleY));
    setHorizontal('0');
    setVertical('0');
    setNotice(null);
    toast.show(
      t('calibration.applied', {
        x: formatTrimmed(accepted.xMM, 2),
        y: formatTrimmed(accepted.yMM, 2),
      }),
    );
  }

  function loadDefaults(): void {
    setX(defaults.backOffsetXMM);
    setY(defaults.backOffsetYMM);
    setScaleX(scaleText(defaults.backScaleX));
    setScaleY(scaleText(defaults.backScaleY));
    setHorizontal('0');
    setVertical('0');
    setReverse(false);
  }

  async function clearSaved(): Promise<void> {
    try {
      await storage().printers.setCalibration(printer.id, undefined);
    } catch {
      setNotice({ kind: 'alert', text: t('calibration.saveError') });
      return;
    }
    loadDefaults();
    setNotice(null);
    toast.show(t('calibration.cleared'));
  }

  const unit = t('calibration.mm');

  return (
    <div className="mx-auto max-w-2xl">
      <p className="mb-3 text-lg font-bold break-words">{printerName}</p>

      <Section title={t('calibration.how.heading')}>
        <ol className="m-0 list-none space-y-2 p-0">
          {(['1', '2', '3', '4'] as const).map((n) => (
            <li key={n} className="flex items-start gap-3 text-fg-muted">
              <span
                aria-hidden="true"
                className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-bold text-accent"
              >
                {n}
              </span>
              <span>{t(`calibration.how.${n}`)}</span>
            </li>
          ))}
        </ol>
      </Section>

      <Section title={t('calibration.sheet.heading')}>
        <SelectField
          label={t('calibration.paper')}
          value={paper}
          options={PAPER_SIZE_IDS.map((id) => ({
            value: id,
            label: `${PAPER_SIZES[id].displayName} · ${t(`paper.${id}.subtitle`)}`,
          }))}
          onChange={(value) => {
            setPaper(value as PaperSizeOption);
            setSheet(null);
          }}
        />
        <div className="mt-3 flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => void createSheet()}>
            {busy ? t('calibration.sheet.working') : t('calibration.sheet.create')}
          </Button>
          {sheet ? (
            <Button
              variant="secondary"
              onClick={() => {
                void printPdf(sheet, 'tibaeati-calibration.pdf');
              }}
            >
              {t('calibration.sheet.open')}
            </Button>
          ) : null}
        </div>
      </Section>

      <Section title={t('calibration.reading.heading')}>
        <p className="mb-4 text-fg-muted">{t('calibration.reading.help')}</p>
        <div className="mb-4 space-y-3">
          <h3 className="font-semibold">{t('calibration.horizontal')}</h3>
          <DirectionToggle
            label={t('calibration.horizontal')}
            startLabel={t('calibration.left')}
            endLabel={t('calibration.right')}
            isEnd={isRight}
            onChange={setIsRight}
          />
          <TextField
            label={`${t('calibration.horizontal')} (${unit})`}
            inputMode="decimal"
            dir="ltr"
            value={horizontal}
            {...errorProp(hError)}
            onChange={(e) => {
              setHorizontal(e.target.value);
            }}
          />
        </div>
        <div className="mb-4 space-y-3">
          <h3 className="font-semibold">{t('calibration.vertical')}</h3>
          <DirectionToggle
            label={t('calibration.vertical')}
            startLabel={t('calibration.up')}
            endLabel={t('calibration.down')}
            isEnd={isDown}
            onChange={setIsDown}
          />
          <TextField
            label={`${t('calibration.vertical')} (${unit})`}
            inputMode="decimal"
            dir="ltr"
            value={vertical}
            {...errorProp(vError)}
            onChange={(e) => {
              setVertical(e.target.value);
            }}
          />
        </div>
        <label className="mb-5 flex min-h-11 cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            checked={reverse}
            onChange={(e) => {
              setReverse(e.target.checked);
            }}
            className="focus-ring size-5 accent-accent"
          />
          <span>{t('calibration.reverse')}</span>
        </label>

        <h3 className="mb-2 font-semibold">{t('calibration.scale.heading')}</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            label={t('calibration.scale.x')}
            inputMode="decimal"
            dir="ltr"
            value={scaleX}
            {...errorProp(sxError)}
            onChange={(e) => {
              setScaleX(e.target.value);
            }}
            onBlur={() => {
              normalizeScale(scaleX, setScaleX);
            }}
          />
          <TextField
            label={t('calibration.scale.y')}
            inputMode="decimal"
            dir="ltr"
            value={scaleY}
            {...errorProp(syError)}
            onChange={(e) => {
              setScaleY(e.target.value);
            }}
            onBlur={() => {
              normalizeScale(scaleY, setScaleY);
            }}
          />
          <TextField
            label={`${t('calibration.scale.measuredWidth')} (${unit})`}
            inputMode="decimal"
            dir="ltr"
            value={measuredWidth}
            onChange={(e) => {
              setMeasuredWidth(e.target.value);
            }}
          />
          <TextField
            label={`${t('calibration.scale.measuredHeight')} (${unit})`}
            inputMode="decimal"
            dir="ltr"
            value={measuredHeight}
            onChange={(e) => {
              setMeasuredHeight(e.target.value);
            }}
          />
        </div>
        <Button variant="secondary" className="mt-3" onClick={calculateScale}>
          {t('calibration.scale.calculate')}
        </Button>
        <p className="mt-2 text-sm text-fg-muted">{t('calibration.scale.hint')}</p>
      </Section>

      <Section title={t('calibration.preview.heading')}>
        <OffsetDiagram xMM={after.x} yMM={after.y} />
        <p dir="auto" className="mt-3 font-semibold">
          {t('calibration.preview.after', {
            x: formatTrimmed(after.x, 2),
            y: formatTrimmed(after.y, 2),
          })}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button disabled={!inputsOk} onClick={() => void apply()}>
            {t('calibration.apply')}
          </Button>
          <Button variant="secondary" onClick={loadDefaults}>
            {t('calibration.useDefaults')}
          </Button>
        </div>
        {notice ? (
          <p
            role={notice.kind}
            className={`mt-3 ${notice.kind === 'alert' ? 'text-warning' : 'text-fg-muted'}`}
          >
            {notice.text}
          </p>
        ) : null}
      </Section>

      <Section title={t('calibration.current.heading')}>
        <p dir="auto" className="font-bold">
          X {formatTrimmed(x, 2)} · Y {formatTrimmed(y, 2)} {unit} · SX {scales.x.toFixed(4)} · SY{' '}
          {scales.y.toFixed(4)}
        </p>
        <p className="mt-1 text-fg-muted" role="status">
          {saved ? t('calibration.current.saved') : t('calibration.current.defaults')}
        </p>
        <Button
          variant="secondary"
          className="mt-3"
          disabled={!saved}
          onClick={() => void clearSaved()}
        >
          {t('calibration.clear')}
        </Button>
      </Section>
    </div>
  );
}

export function CalibrationScreen({ printerId }: { printerId: string }) {
  const t = useT();
  const [, navigate] = useLocation();
  const result = useSavedPrinter(printerId);
  const printer = result.status === 'ready' ? result.printer : undefined;
  const profileId =
    printer && isPrinterProfileId(printer.profileId) ? printer.profileId : undefined;

  return (
    <Screen
      title={t('calibration.title')}
      backLabel={t('nav.back')}
      onBack={() => {
        navigate('/printers');
      }}
    >
      {result.status === 'loading' ? <p role="status">…</p> : null}
      {result.status === 'error' ? <p role="alert">{t('calibration.loadError')}</p> : null}
      {result.status === 'ready' && printer && profileId ? (
        <>
          <Link
            href={`/printers/${printer.id}/wizard`}
            className="focus-ring mb-3 flex min-h-11 items-center justify-center rounded-md border border-accent px-4 font-semibold text-accent"
          >
            {t('wizard.open')}
          </Link>
          <CalibrationForm key={printer.id} printer={printer} profileId={profileId} />
          <PrintableAreaForm key={`area-${printer.id}`} printer={printer} />
          <ToneStripForm key={`tone-${printer.id}`} printer={printer} />
        </>
      ) : null}
      {result.status === 'ready' && !profileId ? (
        <EmptyState
          title={t('calibration.notFound.title')}
          body={t('calibration.notFound.body')}
          action={
            <Link
              href="/printers"
              className="focus-ring inline-flex min-h-11 items-center rounded-md bg-accent px-4 font-semibold text-on-accent"
            >
              {t('calibration.notFound.back')}
            </Link>
          }
        />
      ) : null}
    </Screen>
  );
}
