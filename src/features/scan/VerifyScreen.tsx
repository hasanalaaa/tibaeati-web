import { useEffect, useRef, useState } from 'react';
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
import { backMarks, frontMarks } from '@/domain/calibration/marks';
import {
  DRIFT_ENGINE,
  MIN_SHEETS,
  driftReport,
  sheetCorrection,
  type DriftReport,
} from '@/domain/verification/drift';
import { mergedOverrideValues, safetyAssessment } from '@/domain/verification/verificationMath';
import type { MergedOverrideValues, Proposal } from '@/domain/verification/verificationMath';
import { measureSheetSide } from '@/services/image';
import { storage } from '@/services/storage';
import { Button, Card, ConfirmDialog, Screen } from '@/ui';
import { PhotoPick, type PickedPhoto } from './PhotoPick';
import { confirmationText, measureFailureText, signed } from './scanText';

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

interface SheetPhotos {
  readonly front: PickedPhoto | undefined;
  readonly back: PickedPhoto | undefined;
}

type Side = 'front' | 'back';
const EMPTY: SheetPhotos = { front: undefined, back: undefined };

/** The picked photos of every printed sheet; preview URLs are revoked on replace and unmount. */
function useSheetPhotos() {
  const [sheets, setSheets] = useState<readonly SheetPhotos[]>([EMPTY, EMPTY]);
  const latest = useRef(sheets);
  useEffect(() => {
    latest.current = sheets;
  }, [sheets]);
  useEffect(
    () => () => {
      for (const sheet of latest.current) {
        if (sheet.front) URL.revokeObjectURL(sheet.front.url);
        if (sheet.back) URL.revokeObjectURL(sheet.back.url);
      }
    },
    [],
  );
  const pick = (index: number, side: Side, file: File | undefined) => {
    const next = file ? { file, url: URL.createObjectURL(file) } : undefined;
    // Functional: a duplex PDF fills front and back in the same event.
    setSheets((prev) => {
      const old = prev[index]?.[side];
      // Revoking twice (StrictMode replays updaters) is a no-op.
      if (old && old !== next) URL.revokeObjectURL(old.url);
      return prev.map((s, i) => (i === index ? { ...s, [side]: next } : s));
    });
  };
  const add = () => {
    setSheets((prev) => [...prev, EMPTY]);
  };
  return { sheets, pick, add };
}

type Report = DriftReport & { readonly sheets: number };

/** MatchVerificationView (VER-2): both sides of ≥ 2 printed sheets → averaged duplex correction. */
export function VerifyScreen({ projectId }: { projectId: string }) {
  const t = useT();
  const [, navigate] = useLocation();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const { sheets, pick, add } = useSheetPhotos();
  const [importError, setImportError] = useState<string | undefined>(undefined);
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<Report | undefined>(undefined);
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

  async function record(ctx: Context, r: Report, values?: MergedOverrideValues): Promise<void> {
    if (!ctx.printer) return;
    await storage().printers.recordVerification(ctx.printer.id, {
      at: new Date().toISOString(),
      engine: DRIFT_ENGINE,
      sheets: r.sheets,
      driftMM: r.driftMM,
      spreadMM: r.spreadMM,
      ...(values
        ? {
            applied: { xMM: values.x, yMM: values.y, scaleX: values.scaleX, scaleY: values.scaleY },
          }
        : {}),
    });
  }

  async function run(ctx: Context): Promise<void> {
    const ready = sheets.flatMap((s, i) =>
      s.front && s.back ? [{ i, front: s.front, back: s.back }] : [],
    );
    if (ready.length < MIN_SHEETS) return;
    setRunning(true);
    setReport(undefined);
    setFailure(undefined);
    setImportError(undefined);
    setApplied(undefined);
    setConfirming(false);
    const frontLayout = frontMarks(ctx.paperMM);
    const backLayout = backMarks(ctx.paperMM, ctx.bindingEdge, ctx.active);
    let at: { i: number; side: Side } = { i: 0, side: 'front' };
    try {
      const corrections = [];
      for (const sheet of ready) {
        at = { i: sheet.i, side: 'front' };
        const front = await measureSheetSide(sheet.front.file, ctx.paperMM, frontLayout);
        at = { i: sheet.i, side: 'back' };
        const back = await measureSheetSide(sheet.back.file, ctx.paperMM, backLayout);
        corrections.push(
          sheetCorrection(front.marks, back.marks, ctx.paperMM, ctx.bindingEdge, ctx.active),
        );
      }
      const next = { ...driftReport(corrections, ctx.paperMM, ctx.active), sheets: ready.length };
      setReport(next);
      if (!next.proposal) await record(ctx, next);
    } catch (error) {
      const where = `${t('verify.sheet', { n: at.i + 1 })} · ${t(`verify.side.${at.side}`)}`;
      if (error instanceof DomainError && error.error.code === 'imageDecodingFailed') {
        setImportError(t('verify.err.import', { side: where }));
        pick(at.i, at.side, undefined);
      } else {
        setFailure(`${where}: ${measureFailureText(t, error)}`);
      }
    } finally {
      setRunning(false);
    }
  }

  async function persist(ctx: Context, r: Report, proposal: Proposal): Promise<void> {
    setConfirming(false);
    if (!ctx.printer) return;
    const values = mergedOverrideValues(proposal);
    try {
      await storage().printers.setCalibration(ctx.printer.id, {
        xMM: values.x,
        yMM: values.y,
        scaleX: values.scaleX,
        scaleY: values.scaleY,
      });
      await record(ctx, r, values);
      await storage().journal.recordCalibration(ctx.profileId);
      setApplied(values);
    } catch {
      setFailure(t('verify.err.save'));
    }
  }

  const ctx = load.status === 'ready' ? load.ctx : undefined;
  const readyCount = sheets.filter((s) => s.front && s.back).length;
  const canRun = readyCount >= MIN_SHEETS && !running;
  const proposal = report?.proposal;
  const gate = proposal ? safetyAssessment(proposal) : undefined;
  const mm = (v: number) => formatFixed(v, 2);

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
            {sheets.map((sheet, i) => {
              const n = t('verify.sheet', { n: i + 1 });
              return (
                <fieldset key={i} className="space-y-2">
                  <legend className="text-sm font-semibold">{n}</legend>
                  <div className="flex gap-3">
                    <PhotoPick
                      label={t('editor.side.front')}
                      a11yLabel={`${t('verify.pick.front')} · ${n}`}
                      photo={sheet.front}
                      disabled={running}
                      onFile={(file) => {
                        setImportError(undefined);
                        pick(i, 'front', file);
                      }}
                      {...(sheet.back
                        ? {}
                        : {
                            onSecondPage: (file: File) => {
                              pick(i, 'back', file);
                            },
                          })}
                    />
                    <PhotoPick
                      label={t('editor.side.back')}
                      a11yLabel={`${t('verify.pick.back')} · ${n}`}
                      photo={sheet.back}
                      disabled={running}
                      pdfPage={1}
                      onFile={(file) => {
                        setImportError(undefined);
                        pick(i, 'back', file);
                      }}
                    />
                  </div>
                </fieldset>
              );
            })}
            <Button variant="secondary" className="w-full" disabled={running} onClick={add}>
              {t('verify.addSheet')}
            </Button>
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
            <p id="verify-run-hint" className="text-xs text-fg-subtle">
              {readyCount < MIN_SHEETS ? t('verify.need2') : t('verify.run.hint')}
            </p>
          </Section>

          {report ? (
            <Section title={t('verify.report.title')}>
              <dl>
                <Row label={t('verify.row.drift')} value={mm(report.driftMM)} unit={t('unit.mm')} />
                <Row
                  label={t('verify.row.spread')}
                  value={mm(report.spreadMM)}
                  unit={t('unit.mm')}
                />
                <Row
                  label={t('verify.row.deadband')}
                  value={mm(report.deadbandMM)}
                  unit={t('unit.mm')}
                />
              </dl>
              {proposal && gate ? (
                <>
                  <div className="space-y-1 rounded-2xl bg-input p-3">
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                      <span
                        className={`rounded-full px-2 py-0.5 font-semibold ${
                          gate.kind === 'applyDirectly'
                            ? 'bg-success-soft text-success'
                            : 'bg-warning-soft text-warning'
                        }`}
                      >
                        {t(
                          gate.kind === 'applyDirectly'
                            ? 'verify.gate.safe'
                            : 'verify.gate.confirm',
                        )}
                      </span>
                      <span className="text-fg-muted">{t('verify.proposal.title')}</span>
                    </p>
                    <dl>
                      <Row
                        label={t('verify.new.x')}
                        value={signed(proposal.newOffsetXMM)}
                        unit={t('unit.mm')}
                      />
                      <Row
                        label={t('verify.new.y')}
                        value={signed(proposal.newOffsetYMM)}
                        unit={t('unit.mm')}
                      />
                      <Row
                        label={t('verify.new.scaleX')}
                        value={formatFixed(proposal.newScaleX, 4)}
                      />
                      <Row
                        label={t('verify.new.scaleY')}
                        value={formatFixed(proposal.newScaleY, 4)}
                      />
                    </dl>
                  </div>
                  {!ctx.printer ? (
                    <p className="text-sm text-warning">{t('verify.noPrinter')}</p>
                  ) : applied ? null : (
                    <Button
                      className="w-full"
                      onClick={() => {
                        if (gate.kind === 'applyDirectly') {
                          void persist(ctx, report, proposal);
                        } else {
                          setConfirming(true);
                        }
                      }}
                    >
                      {t('verify.apply')}
                    </Button>
                  )}
                </>
              ) : (
                <p role="status" className="text-sm text-success">
                  {t('verify.withinDeadband')}
                </p>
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

          {report && proposal ? (
            <ConfirmDialog
              open={confirming}
              title={t('verify.confirm.title')}
              confirmLabel={t('verify.confirm.apply')}
              cancelLabel={t('common.cancel')}
              onConfirm={() => void persist(ctx, report, proposal)}
              onCancel={() => {
                setConfirming(false);
              }}
            >
              <p>{confirmationText(t, proposal)}</p>
            </ConfirmDialog>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}
