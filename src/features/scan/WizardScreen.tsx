import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { useT } from '@/app/i18n';
import type { MessageKey } from '@/app/i18n';
import { frontMarks, markSpacingRatio } from '@/domain/calibration/marks';
import { CALIBRATION_HORIZONTAL_REFERENCE_MM as LINE_MM } from '@/domain/calibration/sheet';
import { looksScaled } from '@/domain/calibration/solver';
import { safeFileNameComponent } from '@/domain/fileName';
import { formatFixed } from '@/domain/format';
import type { CalibrationOverride, SavedPrinter } from '@/domain/models/printerState';
import {
  PAPER_SIZES,
  PAPER_SIZE_IDS,
  defaultProjectSettings,
} from '@/domain/models/projectSettings';
import type { PaperSizeOption } from '@/domain/models/projectSettings';
import {
  PRINTER_PROFILES,
  applyPrinterProfile,
  isPrinterProfileId,
  printerSubtitleKey,
  printerTitleKey,
} from '@/domain/printers/profiles';
import type { PrinterProfileId } from '@/domain/printers/profiles';
import { measureSheetSide } from '@/services/image';
import { saveFile } from '@/services/print';
import { storage } from '@/services/storage';
import { Button, Card, NumberField, Screen, SelectField } from '@/ui';
import { PhotoPick, usePickedPhoto } from './PhotoPick';
import { measureFailureText, trim } from './scanText';

const STEPS = ['pickPrinter', 'printSheet', 'scan', 'result'] as const;

function Step({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="mb-3 space-y-3">
      <h2 className="text-base font-bold">{title}</h2>
      {children}
    </Card>
  );
}

function Indicator({ step }: { step: number }) {
  const t = useT();
  return (
    <div className="mb-4 space-y-2">
      <ol className="grid grid-cols-4 gap-2">
        {STEPS.map((name, i) => (
          <li
            key={name}
            aria-current={i === step ? 'step' : undefined}
            aria-label={t('wizard.step.a11y', { n: i + 1, name: t(`wizard.step.${name}`) })}
            className="flex flex-col items-center gap-1 text-xs"
          >
            <span
              className={`flex size-8 items-center justify-center rounded-full font-bold ${
                i <= step ? 'bg-accent text-on-accent' : 'bg-input text-fg-muted'
              }`}
              aria-hidden
            >
              {i < step ? '✓' : i + 1}
            </span>
            <span aria-hidden className={i === step ? 'font-semibold' : 'text-fg-muted'}>
              {t(`wizard.step.short.${name}`)}
            </span>
          </li>
        ))}
      </ol>
      <div className="h-1.5 overflow-hidden rounded-full bg-input" aria-hidden>
        <div className="h-full bg-accent" style={{ width: `${((step + 1) / 4) * 100}%` }} />
      </div>
    </div>
  );
}

function Wizard({ printer, profileId }: { printer: SavedPrinter; profileId: PrinterProfileId }) {
  const t = useT();
  const [step, setStep] = useState(0);
  const [photo, pickPhoto] = usePickedPhoto();
  const [solving, setSolving] = useState(false);
  /** Photo estimate of both printed 150 mm lines; the user confirms them with a ruler. */
  const [estimate, setEstimate] = useState<{ readonly edges: 'detected' | 'assumed' } | undefined>(
    undefined,
  );
  const [readX, setReadX] = useState(LINE_MM);
  const [readY, setReadY] = useState(LINE_MM);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const [saved, setSaved] = useState<CalibrationOverride | undefined>(undefined);
  const [sheetError, setSheetError] = useState<string | undefined>(undefined);
  const [saveError, setSaveError] = useState<string | undefined>(undefined);
  const [creating, setCreating] = useState(false);
  // CAL-PAPER: the sheet is laid out for, and solved against, the paper actually in the printer.
  const [paper, setPaper] = useState<PaperSizeOption>('a4');
  const modelName = t(printerTitleKey(profileId));
  const override = printer.calibration;
  const defaults = PRINTER_PROFILES[profileId].calibration;

  async function createSheet(): Promise<void> {
    setSheetError(undefined);
    setCreating(true);
    try {
      const settings = applyPrinterProfile(
        defaultProjectSettings(),
        profileId,
        override
          ? {
              measured: {
                x: override.xMM,
                y: override.yMM,
                scaleX: override.scaleX,
                scaleY: override.scaleY,
              },
            }
          : {},
      );
      const { exportCalibrationSheetPdf } = await import('@/services/pdf');
      const blob = await exportCalibrationSheetPdf({ ...settings, paperSize: paper }, modelName, {
        translate: (key) => t(key as MessageKey),
      });
      await saveFile(
        blob,
        `tibaeati-calibration-${safeFileNameComponent(modelName, 'Printer')}.pdf`,
      );
    } catch {
      setSheetError(t('wizard.err.sheet'));
    } finally {
      setCreating(false);
    }
  }

  async function processScan(file: File): Promise<void> {
    pickPhoto(file);
    setSolving(true);
    setEstimate(undefined);
    setFailure(undefined);
    setSaved(undefined);
    setSaveError(undefined);
    try {
      const paperMM = PAPER_SIZES[paper].sizeMM;
      const layout = frontMarks(paperMM);
      const side = await measureSheetSide(file, paperMM, layout);
      const [rx, ry] = markSpacingRatio(side.marks, layout);
      if (looksScaled(rx, ry)) {
        setFailure(t('calibration.scaledPrint'));
      } else {
        setReadX(Math.round(LINE_MM * rx * 10) / 10);
        setReadY(Math.round(LINE_MM * ry * 10) / 10);
        setEstimate({ edges: side.edges });
      }
    } catch (error) {
      setFailure(measureFailureText(t, error));
    } finally {
      setStep(3);
      setSolving(false);
    }
  }

  async function save(): Promise<void> {
    if (!estimate || saved) return;
    setSaveError(undefined);
    // CAL-2: absolute scale from the ruler, the printed line's length against its nominal 150 mm.
    const scaleX = Math.round((LINE_MM / readX) * 10_000) / 10_000;
    const scaleY = Math.round((LINE_MM / readY) * 10_000) / 10_000;
    if (!(readX > 0 && readY > 0) || looksScaled(scaleX, scaleY)) {
      setSaveError(t('calibration.scaledPrint'));
      return;
    }
    // D11: the wizard measures scale only, so the current X/Y offsets are kept, not zeroed.
    const values: CalibrationOverride = {
      xMM: override?.xMM ?? defaults.backOffsetXMM,
      yMM: override?.yMM ?? defaults.backOffsetYMM,
      scaleX,
      scaleY,
    };
    try {
      await storage().printers.setCalibration(printer.id, values);
      await storage().journal.recordCalibration(profileId);
      setSaved(values);
    } catch {
      setSaveError(t('wizard.err.save'));
    }
  }

  function resetScan(): void {
    pickPhoto(undefined);
    setEstimate(undefined);
    setFailure(undefined);
    setSaved(undefined);
    setSaveError(undefined);
    setStep(2);
  }

  return (
    <>
      <Indicator step={step} />
      {step === 0 ? (
        <Step title={t('wizard.s1.title')}>
          <div>
            <p className="font-semibold">
              {printer.nickname === '' ? modelName : `${printer.nickname} · ${modelName}`}
            </p>
            <p className="text-sm text-fg-muted">{t(printerSubtitleKey(profileId))}</p>
          </div>
          {override ? (
            <p className="text-sm text-success">
              {t('wizard.s1.override', { x: trim(override.xMM), y: trim(override.yMM) })}
            </p>
          ) : null}
          <p className="text-xs text-fg-subtle">{t('wizard.s1.changeHint')}</p>
          <Button
            className="w-full"
            onClick={() => {
              setStep(1);
            }}
          >
            {t('wizard.s1.next')}
          </Button>
        </Step>
      ) : null}

      {step === 1 ? (
        <Step title={t('wizard.s2.title')}>
          <ol className="list-decimal space-y-1 ps-5 text-sm">
            <li>{t('wizard.s2.i1')}</li>
            <li>{t('wizard.s2.i2')}</li>
            <li>{t('wizard.s2.i3')}</li>
          </ol>
          {sheetError ? (
            <p role="alert" className="text-sm text-warning">
              {sheetError}
            </p>
          ) : null}
          <SelectField
            label={t('calibration.paper')}
            value={paper}
            options={PAPER_SIZE_IDS.map((id) => ({
              value: id,
              label: `${PAPER_SIZES[id].displayName} · ${t(`paper.${id}.subtitle`)}`,
            }))}
            onChange={(value) => {
              setPaper(value as PaperSizeOption);
            }}
          />
          <Button className="w-full" disabled={creating} onClick={() => void createSheet()}>
            {t('wizard.s2.create')}
          </Button>
          <Button
            variant="secondary"
            className="w-full"
            onClick={() => {
              setStep(2);
            }}
          >
            {t('wizard.s2.next')}
          </Button>
        </Step>
      ) : null}

      {step === 2 ? (
        <Step title={t('wizard.s3.title')}>
          <p className="text-sm text-fg-muted">{t('wizard.s3.body')}</p>
          <p className="text-sm text-fg-muted">{t('scan.pick.scannerHint')}</p>
          <div className="flex">
            <PhotoPick
              label={solving ? t('wizard.s3.analyzing') : t('wizard.s3.choose')}
              a11yLabel={t('wizard.s3.choose')}
              photo={photo}
              disabled={solving}
              onFile={(file) => void processScan(file)}
            />
          </div>
          {solving ? (
            <p role="status" className="sr-only">
              {t('wizard.s3.analyzing')}
            </p>
          ) : null}
          <p className="text-xs text-fg-subtle">{t('wizard.s3.caption')}</p>
        </Step>
      ) : null}

      {step === 3 ? (
        <Step title={t('wizard.s4.title')}>
          {photo ? (
            <img
              src={photo.url}
              alt={t('wizard.s3.previewA11y')}
              className="mx-auto max-h-45 rounded-lg object-contain"
            />
          ) : null}
          {estimate && !saved ? (
            <>
              <p className="text-sm">{t('wizard.r.estimate')}</p>
              {estimate.edges === 'assumed' ? (
                <p className="text-sm text-warning">{t('wizard.r.assumed')}</p>
              ) : null}
              <NumberField
                label={t('wizard.r.readX')}
                value={readX}
                onChange={setReadX}
                step={0.5}
                min={100}
                max={200}
                unit={t('unit.mm')}
                fractionDigits={1}
              />
              <NumberField
                label={t('wizard.r.readY')}
                value={readY}
                onChange={setReadY}
                step={0.5}
                min={100}
                max={200}
                unit={t('unit.mm')}
                fractionDigits={1}
              />
              <dl className="space-y-1">
                {(
                  [
                    ['wizard.r.scaleX', formatFixed(LINE_MM / readX, 4)],
                    ['wizard.r.scaleY', formatFixed(LINE_MM / readY, 4)],
                  ] as const
                ).map(([key, value]) => (
                  <div key={key} className="flex justify-between gap-3">
                    <dt className="text-fg-muted">{t(key)}</dt>
                    <dd className="font-mono tabular-nums" dir="ltr">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
              {saveError ? (
                <p role="alert" className="text-sm text-warning">
                  {saveError}
                </p>
              ) : null}
              <Button className="w-full" onClick={() => void save()}>
                {t('wizard.r.save')}
              </Button>
            </>
          ) : null}
          {saved ? (
            <div role="status" className="space-y-1">
              <p className="font-semibold text-success">{t('wizard.saved.title')}</p>
              <p className="font-mono text-sm" dir="ltr">
                {t('wizard.saved.values', {
                  x: trim(saved.xMM),
                  y: trim(saved.yMM),
                  sx: formatFixed(saved.scaleX, 4),
                  sy: formatFixed(saved.scaleY, 4),
                })}
              </p>
              <p className="text-sm text-fg-muted">{t('wizard.saved.body')}</p>
            </div>
          ) : null}
          {estimate ? (
            <Button variant="secondary" className="w-full" onClick={resetScan}>
              {t('wizard.r.rescan')}
            </Button>
          ) : null}
          {failure ? (
            <>
              <p className="font-semibold">{t('wizard.failed.title')}</p>
              <p role="alert" className="text-sm text-warning">
                {failure}
              </p>
              <Button className="w-full" onClick={resetScan}>
                {t('wizard.r.retry')}
              </Button>
            </>
          ) : null}
        </Step>
      ) : null}

      <Step title={t('wizard.manual.title')}>
        <p className="text-sm text-fg-muted">{t('wizard.manual.body')}</p>
        <Link
          href={`/printers/${printer.id}/calibration`}
          title={t('verify.manual.hint')}
          className="focus-ring inline-flex min-h-11 items-center rounded-md border border-border px-4 font-semibold"
        >
          {t('calibration.title')}
        </Link>
      </Step>
    </>
  );
}

/** CalibrationWizardView: print the test sheet, photograph it, save the measured scale. */
export function WizardScreen({ printerId }: { printerId: string }) {
  const t = useT();
  const [, navigate] = useLocation();
  const [printer, setPrinter] = useState<SavedPrinter | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void storage()
      .printers.current()
      .then(
        (state) => state.savedPrinters.find((p) => p.id === printerId) ?? null,
        () => null,
      )
      .then((found) => {
        if (live) setPrinter(found);
      });
    return () => {
      live = false;
    };
  }, [printerId]);
  const profileId =
    printer && isPrinterProfileId(printer.profileId) ? printer.profileId : undefined;

  return (
    <Screen
      title={t('wizard.title')}
      backLabel={t('nav.back')}
      onBack={() => {
        navigate(`/printers/${printerId}/calibration`);
      }}
    >
      {printer === undefined ? <p role="status">…</p> : null}
      {printer && profileId ? <Wizard printer={printer} profileId={profileId} /> : null}
      {printer === null || (printer && !profileId) ? (
        <p role="alert">{t('calibration.notFound.title')}</p>
      ) : null}
    </Screen>
  );
}
