import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { useT } from '@/app/i18n';
import { DomainError } from '@/domain/errors';
import { formatFixed } from '@/domain/format';
import { activePrinter, activePrinterSelection } from '@/domain/models/printerState';
import type { SavedPrinter } from '@/domain/models/printerState';
import type { Size } from '@/domain/geometry';
import {
  PAPER_SIZES,
  defaultProjectSettings,
  duplexCalibration,
} from '@/domain/models/projectSettings';
import type {
  DuplexBindingEdge,
  DuplexCalibrationTransform,
} from '@/domain/models/projectSettings';
import { applyPrinterProfile } from '@/domain/printers/profiles';
import type { PrinterProfileId } from '@/domain/printers/profiles';
import { VERIFICATION_MAX_SIDE } from '@/domain/scan/frame';
import { verifySheets } from '@/domain/scan/pipeline';
import type { VerificationReport } from '@/domain/scan/pipeline';
import type { MergedOverrideValues } from '@/domain/verification/verificationMath';
import { scanSheet } from '@/services/image';
import { storage } from '@/services/storage';
import { Button, Card, ConfirmDialog, Screen } from '@/ui';
import { PhotoPick, usePickedPhoto } from './PhotoPick';
import { confirmationText, signed, verificationFailureText } from './scanText';

interface Context {
  readonly bindingEdge: DuplexBindingEdge;
  readonly active: DuplexCalibrationTransform;
  readonly profileId: PrinterProfileId;
  readonly printer: SavedPrinter | undefined;
  /** CAL-PAPER: the project's paper, which the photographed sheets were printed on. */
  readonly paperMM: Size;
}

type Load = { status: 'loading' } | { status: 'notFound' } | { status: 'ready'; ctx: Context };

function Row({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <dt className="text-fg-muted">{label}</dt>
      <dd className="font-mono tabular-nums" dir="ltr">
        {value}
        {unit ? <span className="ms-1 font-sans text-fg-subtle">{unit}</span> : null}
      </dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="mb-3 space-y-3">
      <h2 className="text-base font-bold">{title}</h2>
      {children}
    </Card>
  );
}

/** MatchVerificationView: two photos of the printed test sheet → measured duplex correction. */
export function VerifyScreen({ projectId }: { projectId: string }) {
  const t = useT();
  const [, navigate] = useLocation();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [front, pickFront] = usePickedPhoto();
  const [back, pickBack] = usePickedPhoto();
  const [importError, setImportError] = useState<string | undefined>(undefined);
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<VerificationReport | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const [applied, setApplied] = useState<MergedOverrideValues | undefined>(undefined);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    const run = new AbortController();
    // A function, so the check is re-evaluated after each await (narrowing would freeze it).
    const stale = () => run.signal.aborted;
    void (async () => {
      let stored;
      let printers;
      try {
        [stored, printers] = await Promise.all([
          storage().projects.get(projectId),
          storage().printers.current(),
        ]);
      } catch {
        stored = undefined;
      }
      if (stale()) return;
      if (!stored || !printers) {
        setLoad({ status: 'notFound' });
        return;
      }
      const selection = activePrinterSelection(printers);
      const settings = applyPrinterProfile(
        defaultProjectSettings(),
        selection.profileId,
        selection.measured ? { measured: selection.measured } : {},
      );
      setLoad({
        status: 'ready',
        ctx: {
          // D16: the project's binding edge, not always the long edge.
          bindingEdge: stored.settings.duplexBindingEdge,
          paperMM: PAPER_SIZES[stored.settings.paperSize].sizeMM,
          active: duplexCalibration(settings),
          profileId: selection.profileId,
          printer: activePrinter(printers),
        },
      });
    })();
    return () => {
      run.abort();
    };
  }, [projectId]);

  const choose = (side: 'front' | 'back') => (file: File) => {
    setImportError(undefined);
    (side === 'front' ? pickFront : pickBack)(file);
  };

  async function run(ctx: Context): Promise<void> {
    if (!front || !back) return;
    setRunning(true);
    setReport(undefined);
    setFailure(undefined);
    setApplied(undefined);
    setConfirming(false);
    let side: 'front' | 'back' = 'front';
    try {
      const frontSheet = await scanSheet(front.file, VERIFICATION_MAX_SIDE);
      side = 'back';
      const backSheet = await scanSheet(back.file, VERIFICATION_MAX_SIDE);
      setReport(verifySheets(frontSheet, backSheet, ctx.bindingEdge, ctx.active, ctx.paperMM));
    } catch (error) {
      if (error instanceof DomainError && error.error.code === 'imageDecodingFailed') {
        setImportError(t('verify.err.import', { side: t(`verify.side.${side}`) }));
        (side === 'front' ? pickFront : pickBack)(undefined);
      } else {
        setFailure(verificationFailureText(t, error));
      }
    } finally {
      setRunning(false);
    }
  }

  async function persist(ctx: Context, values: MergedOverrideValues): Promise<void> {
    setConfirming(false);
    if (!ctx.printer) return;
    try {
      await storage().printers.setCalibration(ctx.printer.id, {
        xMM: values.x,
        yMM: values.y,
        scaleX: values.scaleX,
        scaleY: values.scaleY,
      });
      await storage().journal.recordCalibration(ctx.profileId);
      setApplied(values);
    } catch {
      setFailure(t('verify.err.save'));
    }
  }

  const ctx = load.status === 'ready' ? load.ctx : undefined;
  const canRun = front !== undefined && back !== undefined && !running;
  const percent = report ? formatFixed(report.measurement.confidence * 100, 0) : '0';

  return (
    <Screen
      title={t('verify.title')}
      backLabel={t('nav.back')}
      onBack={() => {
        navigate(`/project/${projectId}/preview`);
      }}
    >
      {load.status === 'loading' ? <p role="status">…</p> : null}
      {load.status === 'notFound' ? <p role="alert">{t('preview.notFound')}</p> : null}
      {ctx ? (
        <>
          <Section title={t('verify.capture.title')}>
            <p className="text-sm text-fg-muted">{t('verify.capture.body')}</p>
            <p className="text-sm text-fg-muted">{t('scan.pick.scannerHint')}</p>
            <div className="flex gap-3">
              <PhotoPick
                label={t('editor.side.front')}
                a11yLabel={t('verify.pick.front')}
                photo={front}
                disabled={running}
                onFile={choose('front')}
                {...(back ? {} : { onSecondPage: choose('back') })}
              />
              <PhotoPick
                label={t('editor.side.back')}
                a11yLabel={t('verify.pick.back')}
                photo={back}
                disabled={running}
                pdfPage={1}
                onFile={choose('back')}
              />
            </div>
            {importError ? (
              <p role="alert" className="text-sm text-warning">
                {importError}
              </p>
            ) : null}
            <Button
              className="w-full"
              disabled={!canRun}
              aria-describedby="verify-run-hint"
              onClick={() => void run(ctx)}
            >
              {running ? t('verify.running') : t('verify.run')}
            </Button>
            <p id="verify-run-hint" className="sr-only">
              {t('verify.run.hint')}
            </p>
          </Section>

          {report ? (
            <Section title={t('verify.report.title')}>
              <dl>
                <Row
                  label={t('verify.row.driftX')}
                  value={signed(report.measurement.residualOffsetXMM)}
                  unit={t('unit.mm')}
                />
                <Row
                  label={t('verify.row.driftY')}
                  value={signed(report.measurement.residualOffsetYMM)}
                  unit={t('unit.mm')}
                />
                <Row
                  label={t('verify.row.scaleX')}
                  value={`${signed((report.measurement.residualScaleX - 1) * 100)}%`}
                />
                <Row
                  label={t('verify.row.scaleY')}
                  value={`${signed((report.measurement.residualScaleY - 1) * 100)}%`}
                />
              </dl>
              <div>
                <div className="flex justify-between text-sm">
                  <span>{t('verify.confidence')}</span>
                  <span dir="ltr">{percent}%</span>
                </div>
                <div
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Number(percent)}
                  aria-label={t('verify.confidence.a11y', { percent })}
                  className="mt-1 h-2 overflow-hidden rounded-full bg-input"
                >
                  <div
                    className={`h-full ${report.measurement.confidence >= 0.55 ? 'bg-success' : 'bg-warning'}`}
                    style={{ width: `${report.measurement.confidence * 100}%` }}
                  />
                </div>
              </div>
              <div className="space-y-1 rounded-2xl bg-input p-3">
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <span
                    className={`rounded-full px-2 py-0.5 font-semibold ${
                      report.safetyGate.kind === 'applyDirectly'
                        ? 'bg-success-soft text-success'
                        : 'bg-warning-soft text-warning'
                    }`}
                  >
                    {t(
                      report.safetyGate.kind === 'applyDirectly'
                        ? 'verify.gate.safe'
                        : 'verify.gate.confirm',
                    )}
                  </span>
                  <span className="text-fg-muted">{t('verify.proposal.title')}</span>
                </p>
                <dl>
                  <Row
                    label={t('verify.new.x')}
                    value={signed(report.proposal.newOffsetXMM)}
                    unit={t('unit.mm')}
                  />
                  <Row
                    label={t('verify.new.y')}
                    value={signed(report.proposal.newOffsetYMM)}
                    unit={t('unit.mm')}
                  />
                  <Row
                    label={t('verify.new.scaleX')}
                    value={formatFixed(report.proposal.newScaleX, 4)}
                  />
                  <Row
                    label={t('verify.new.scaleY')}
                    value={formatFixed(report.proposal.newScaleY, 4)}
                  />
                </dl>
              </div>
              {!ctx.printer ? (
                <p className="text-sm text-warning">{t('verify.noPrinter')}</p>
              ) : applied ? null : (
                <Button
                  className="w-full"
                  onClick={() => {
                    if (report.safetyGate.kind === 'applyDirectly') {
                      void persist(ctx, report.mergedValues);
                    } else {
                      setConfirming(true);
                    }
                  }}
                >
                  {t('verify.apply')}
                </Button>
              )}
            </Section>
          ) : null}

          {failure ? (
            <Section title={t('verify.failed.title')}>
              <p role="alert" className="text-sm text-warning">
                {failure}
              </p>
            </Section>
          ) : null}

          {applied ? (
            <Section title={t('verify.applied.title')}>
              <p role="status" className="text-sm text-success">
                {t('verify.applied.body')}
              </p>
            </Section>
          ) : null}

          <Section title={t('verify.manual.title')}>
            <p className="text-sm text-fg-muted">{t('verify.manual.body')}</p>
            <Link
              href={ctx.printer ? `/printers/${ctx.printer.id}/calibration` : '/printers'}
              title={t('verify.manual.hint')}
              className="focus-ring inline-flex min-h-11 items-center rounded-md border border-border px-4 font-semibold"
            >
              {t('calibration.title')}
            </Link>
          </Section>

          {report ? (
            <ConfirmDialog
              open={confirming}
              title={t('verify.confirm.title')}
              confirmLabel={t('verify.confirm.apply')}
              cancelLabel={t('common.cancel')}
              onConfirm={() => void persist(ctx, report.mergedValues)}
              onCancel={() => {
                setConfirming(false);
              }}
            >
              <p>{confirmationText(t, report.proposal)}</p>
            </ConfirmDialog>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}
