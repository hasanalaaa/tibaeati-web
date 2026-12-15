import type { Dispatch, ReactNode } from 'react';
import { useT } from '@/app/i18n';
import { AVAILABLE_EXPORT_DPIS, FIXED_PDF_IMAGE_DPI } from '@/domain/constants';
import { formatFixed, formatTrimmed } from '@/domain/format';
import { buildLayout } from '@/domain/layout/engine';
import { registrationStatus } from '@/domain/layout/types';
import type { PrintProject } from '@/domain/models/printProject';
import type { ActivePrinterSelection } from '@/domain/models/printerState';
import {
  DUPLEX_BINDING_EDGES,
  PAPER_SIZES,
  PAPER_SIZE_IDS,
  clampedExportDPI,
  duplexEdgeTitleKey,
  exportQualityKey,
  marginPresetTitleKey,
} from '@/domain/models/projectSettings';
import type {
  DuplexBindingEdge,
  PaperSizeOption,
  ProjectSettings,
} from '@/domain/models/projectSettings';
import { canExport, preflightHeadline } from '@/domain/preflight/types';
import type { PreflightFix, PreflightReport } from '@/domain/preflight/types';
import { autoOptimizationSummary } from '@/domain/printers/profiles';
import type { PrinterProfileId } from '@/domain/printers/profiles';
import { modeCardKinds, modePrimaryKind } from '@/domain/modes';
import { LOCKED_TEMPLATES, cardKindTitleKey, exactSizeMM } from '@/domain/templates';
import { millimetresToPixels } from '@/domain/units';
import { Button, NumberField, SegmentedControl, SelectField, TextField, Toggle } from '@/ui';
import type { EditorAction } from './model/editorState';
import type { EditorWarning } from './model/warnings';
import type { SaveStatus } from './useProjectEditor';

export function Panel({
  title,
  children,
}: {
  readonly title?: string;
  readonly children: ReactNode;
}) {
  return (
    <section className="space-y-3 rounded-3xl border border-border bg-surface p-4 shadow-sm">
      {title ? <h2 className="font-bold">{title}</h2> : null}
      {children}
    </section>
  );
}

export function ProgressPanel({
  completed,
  total,
  ready,
}: {
  readonly completed: number;
  readonly total: number;
  readonly ready: boolean;
}) {
  const t = useT();
  const fraction = total === 0 ? 0 : completed / total;
  return (
    <Panel>
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="rounded-full bg-accent-soft px-3 py-1 font-semibold text-accent">
          {t('editor.progress.completed')} · <bdi>{`${completed}/${total}`}</bdi>
        </span>
        <span className={ready ? 'text-success' : 'text-fg-muted'}>
          {t(ready ? 'editor.progress.ready' : 'editor.progress.needImage')}
        </span>
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={completed}
        aria-label={t('editor.progress.completed')}
        className="h-2.5 overflow-hidden rounded-full bg-input"
      >
        <div
          className="h-full rounded-full bg-accent transition-[width] motion-reduce:transition-none"
          style={{ width: `${fraction * 100}%` }}
        />
      </div>
    </Panel>
  );
}

export function TemplatePanel({ project }: { readonly project: PrintProject }) {
  const t = useT();
  const primary = modePrimaryKind(project.mode);
  const mm = (kind: 'unified' | 'housing') => {
    const s = exactSizeMM(LOCKED_TEMPLATES[kind]);
    return `${formatFixed(s.width, 2)} × ${formatFixed(s.height, 2)} mm`;
  };
  const dpi = clampedExportDPI(project.settings);
  const bleed = Math.max(0, project.settings.bleedMM) * 2;
  const list = modeCardKinds(project.mode)
    .map((kind) => {
      const s = exactSizeMM(LOCKED_TEMPLATES[kind]);
      const w = Math.ceil(millimetresToPixels(s.width + bleed, dpi));
      const h = Math.ceil(millimetresToPixels(s.height + bleed, dpi));
      return `${t(cardKindTitleKey(kind))}: ${w} × ${h}`;
    })
    .join(' · ');
  return (
    <Panel title={t('editor.template.title')}>
      <p className="text-sm font-semibold">
        {primary ? (
          <>
            {t(cardKindTitleKey(primary))} ·{' '}
            <bdi className="font-mono font-normal">{mm(primary)}</bdi>
          </>
        ) : (
          t('editor.template.mixed')
        )}
      </p>
      <p className="text-sm text-fg-muted">{t('editor.template.body')}</p>
      <p className="rounded-2xl bg-input p-3 text-sm">
        {t('editor.idealResolution', { dpi: Math.round(dpi), list })}
      </p>
    </Panel>
  );
}

export function PreflightPanel({
  report,
  warnings,
  onFix,
}: {
  readonly report: PreflightReport;
  readonly warnings: readonly EditorWarning[];
  readonly onFix: (fix: PreflightFix) => void;
}) {
  const t = useT();
  const ok = canExport(report);
  return (
    <Panel>
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className={`flex size-9 shrink-0 items-center justify-center rounded-full ${ok ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger'}`}
        >
          {ok ? '✓' : '!'}
        </span>
        <div>
          <h2 className="font-bold">{t('editor.preflight.title')}</h2>
          <p className="text-sm text-fg-muted">{t(preflightHeadline(report))}</p>
        </div>
      </div>
      {report.issues.length > 0 ? (
        <ul className="space-y-2">
          {report.issues.slice(0, 4).map((issue) => (
            <li key={issue.id} className="flex gap-2 text-sm">
              <span
                aria-hidden="true"
                className={
                  issue.severity === 'blocking'
                    ? 'text-danger'
                    : issue.severity === 'warning'
                      ? 'text-warning'
                      : 'text-fg-subtle'
                }
              >
                ●
              </span>
              <span>
                <span className="font-semibold">{t(issue.title)}</span>
                <span className="block text-fg-muted">{t(issue.detail)}</span>
                {issue.fix ? (
                  <Button
                    variant="secondary"
                    className="mt-1"
                    onClick={() => {
                      if (issue.fix) onFix(issue.fix);
                    }}
                  >
                    {t(`preflight.fix.${issue.fix.kind}`)}
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {warnings.length > 0 ? (
        <div className="rounded-2xl bg-warning-soft p-3">
          <h3 className="text-sm font-semibold">{t('editor.warnings.title')}</h3>
          <ul className="mt-1 list-inside list-disc text-sm">
            {warnings.map((w) => (
              <li key={w.key}>{t(w.key, w.count === undefined ? {} : { count: w.count })}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </Panel>
  );
}

export function NamePanel({
  name,
  onRename,
  onSaveNow,
  saveStatus,
  canSave,
  everSaved,
}: {
  readonly name: string;
  readonly onRename: (name: string) => void;
  readonly onSaveNow: () => void;
  readonly saveStatus: SaveStatus;
  readonly canSave: boolean;
  readonly everSaved: boolean;
}) {
  const t = useT();
  const note =
    saveStatus === 'error'
      ? t('editor.save.error')
      : saveStatus === 'pending' || saveStatus === 'saving'
        ? t('editor.save.pending')
        : everSaved
          ? t('editor.save.saved')
          : t('editor.save.auto');
  return (
    <Panel title={t('editor.name.title')}>
      <TextField
        label={t('editor.name.title')}
        hideLabel
        value={name}
        placeholder={t('editor.name.placeholder')}
        maxLength={80}
        onChange={(event) => {
          onRename(event.currentTarget.value);
        }}
      />
      <Button variant="secondary" className="w-full" disabled={!canSave} onClick={onSaveNow}>
        {t('editor.save.now')}
      </Button>
      <p
        role="status"
        className={`text-sm ${saveStatus === 'error' ? 'text-danger' : 'text-fg-muted'}`}
      >
        {note}
      </p>
    </Panel>
  );
}

const field = (dispatch: Dispatch<EditorAction>, patch: Partial<ProjectSettings>, key: string) => {
  dispatch({ type: 'updateSettings', patch, coalesce: key });
};

export function SetupPanel({
  settings,
  profileId,
  dispatch,
}: {
  readonly settings: ProjectSettings;
  readonly profileId: PrinterProfileId;
  readonly dispatch: Dispatch<EditorAction>;
}) {
  const t = useT();
  return (
    <>
      <Panel title={t('editor.quickSetup.title')}>
        <div dir="ltr" className="grid grid-cols-3 gap-2">
          {(['compact', 'balanced', 'printSafe'] as const).map((preset) => {
            const selected = settings.marginPreset === preset;
            return (
              <button
                key={preset}
                type="button"
                aria-pressed={selected}
                onClick={() => {
                  dispatch({ type: 'applyMarginPreset', preset });
                }}
                className={`focus-ring min-h-19 rounded-2xl border p-2 text-center ${selected ? 'border-accent bg-accent-soft' : 'border-border bg-surface-strong'}`}
              >
                <span className="block font-semibold">{t(marginPresetTitleKey(preset))}</span>
                <span className="block text-xs text-fg-muted">
                  {t(`editor.preset.desc.${preset}`)}
                </span>
              </button>
            );
          })}
        </div>
      </Panel>

      <Panel title={t('editor.paper.title')}>
        <SelectField
          label={t('editor.paper.title')}
          value={settings.paperSize}
          options={PAPER_SIZE_IDS.map((id) => ({
            value: id,
            label: `${PAPER_SIZES[id].displayName} · ${t(`paper.${id}.subtitle`)}`,
          }))}
          onChange={(value) => {
            dispatch({ type: 'setPaper', paper: value as PaperSizeOption, profileId });
          }}
        />
      </Panel>

      <Panel title={t('editor.margins.title')}>
        <p className="text-sm text-fg-muted">
          {t('editor.margins.gapSummary', {
            h: formatTrimmed(settings.horizontalGapMM, 1),
            v: formatTrimmed(settings.verticalGapMM, 1),
          })}
        </p>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-1">
          {(
            [
              ['editor.margin.top', 'marginTopMM'],
              ['editor.margin.bottom', 'marginBottomMM'],
              ['editor.margin.right', 'marginTrailingMM'],
              ['editor.margin.left', 'marginLeadingMM'],
              ['editor.margin.gapH', 'horizontalGapMM'],
              ['editor.margin.gapV', 'verticalGapMM'],
              ['editor.margin.safeArea', 'safeAreaMM'],
            ] as const
          ).map(([label, key]) => (
            <NumberField
              key={key}
              label={t(label)}
              value={settings[key]}
              step={0.5}
              min={0}
              unit={t('unit.mm')}
              fractionDigits={1}
              onChange={(value) => {
                field(dispatch, { [key]: value }, key);
              }}
            />
          ))}
        </div>
      </Panel>
    </>
  );
}

export function CalibrationPanel({
  project,
  dispatch,
  update,
}: {
  readonly project: PrintProject;
  readonly dispatch: Dispatch<EditorAction>;
  /** The printer's newer calibration, held back because this project's values were edited. */
  readonly update: ActivePrinterSelection | undefined;
}) {
  const t = useT();
  const { settings } = project;
  const status = registrationStatus(buildLayout(project).registrationReport);
  return (
    <Panel title={t('editor.calibration.title')}>
      {update ? (
        <div className="rounded-2xl bg-warning-soft p-3 text-sm" role="status">
          <p>{t('editor.calibration.newerAvailable')}</p>
          <Button
            variant="secondary"
            className="mt-2 w-full"
            onClick={() => {
              dispatch({ type: 'applyPrinter', ...update });
            }}
          >
            {t('editor.calibration.useNewer')}
          </Button>
        </div>
      ) : null}
      <SegmentedControl
        label={t('editor.duplexEdge')}
        options={DUPLEX_BINDING_EDGES.map((edge) => ({
          value: edge,
          label: t(duplexEdgeTitleKey(edge)),
        }))}
        value={settings.duplexBindingEdge}
        onChange={(edge: DuplexBindingEdge) => {
          dispatch({ type: 'updateSettings', patch: { duplexBindingEdge: edge } });
        }}
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-1">
        <NumberField
          label={t('editor.backOffsetX')}
          value={settings.backOffsetXMM}
          step={0.1}
          unit={t('unit.mm')}
          fractionDigits={2}
          onChange={(v) => {
            field(dispatch, { backOffsetXMM: v }, 'backOffsetXMM');
          }}
        />
        <NumberField
          label={t('editor.backOffsetY')}
          value={settings.backOffsetYMM}
          step={0.1}
          unit={t('unit.mm')}
          fractionDigits={2}
          onChange={(v) => {
            field(dispatch, { backOffsetYMM: v }, 'backOffsetYMM');
          }}
        />
        <NumberField
          label={t('editor.scaleX')}
          value={settings.backScaleX}
          step={0.001}
          min={0.97}
          max={1.03}
          fractionDigits={3}
          onChange={(v) => {
            field(dispatch, { backScaleX: v }, 'backScaleX');
          }}
        />
        <NumberField
          label={t('editor.scaleY')}
          value={settings.backScaleY}
          step={0.001}
          min={0.97}
          max={1.03}
          fractionDigits={3}
          onChange={(v) => {
            field(dispatch, { backScaleY: v }, 'backScaleY');
          }}
        />
      </div>
      <p className="text-sm text-success" role="status">
        {t(status)}
      </p>
      <div className="space-y-1">
        {(
          [
            ['editor.flipH', 'flipBackHorizontally'],
            ['editor.flipV', 'flipBackVertically'],
          ] as const
        ).map(([label, key]) => (
          <Toggle
            key={key}
            label={t(label)}
            checked={settings[key]}
            onChange={(checked) => {
              dispatch({ type: 'updateSettings', patch: { [key]: checked } });
            }}
          />
        ))}
      </div>
      {/* UX-2: marks only matter to a print shop; most users never open this. */}
      <details className="rounded-2xl bg-input px-3">
        <summary className="focus-ring flex min-h-11 cursor-pointer items-center font-semibold">
          {t('editor.printShop')}
        </summary>
        <div className="space-y-1 pb-2">
          {(
            [
              ['editor.cropMarks', 'showCropMarks'],
              ['editor.registrationMarks', 'showRegistrationMarks'],
              ['editor.safeAreaPreview', 'showSafeAreaInPreview'],
            ] as const
          ).map(([label, key]) => (
            <Toggle
              key={key}
              label={t(label)}
              checked={settings[key]}
              onChange={(checked) => {
                dispatch({ type: 'updateSettings', patch: { [key]: checked } });
              }}
            />
          ))}
        </div>
      </details>
    </Panel>
  );
}

export function ExportPanel({
  settings,
  profileId,
  dispatch,
}: {
  readonly settings: ProjectSettings;
  readonly profileId: PrinterProfileId;
  readonly dispatch: Dispatch<EditorAction>;
}) {
  const t = useT();
  const dpi = clampedExportDPI(settings);
  return (
    <Panel title={t('editor.export.title')}>
      <Toggle
        label={t('editor.export.autoTune')}
        checked={settings.autoOptimizeForPrinter}
        onChange={(enabled) => {
          dispatch({ type: 'setAutoOptimize', enabled, profileId });
        }}
      />
      {settings.autoOptimizeForPrinter ? (
        <p className="text-sm text-fg-muted">{t(autoOptimizationSummary(settings, profileId))}</p>
      ) : null}
      <SelectField
        label="DPI"
        value={String(dpi)}
        options={AVAILABLE_EXPORT_DPIS.map((value) => ({
          value: String(value),
          label: t('editor.export.dpiOption', { dpi: value }),
        }))}
        onChange={(value) => {
          dispatch({ type: 'setExportDpi', dpi: Number(value) });
        }}
      />
      <Button
        variant="secondary"
        className="w-full"
        onClick={() => {
          dispatch({ type: 'optimize', profileId });
        }}
      >
        {t('editor.export.applyBest')}
      </Button>
      <p className="text-sm text-fg-muted">
        {t('editor.export.help', { dpi, quality: t(exportQualityKey(settings)) })}
      </p>
      {dpi > FIXED_PDF_IMAGE_DPI ? (
        <p className="text-sm text-fg-muted">{t('editor.export.veryHigh')}</p>
      ) : null}
    </Panel>
  );
}
