import { useEffect, useState } from 'react';
import { useT } from '@/app/i18n';
import { formatFixed } from '@/domain/format';
import {
  defaultEnhanceOptions,
  type EnhanceOptions,
  type EnhancePreset,
} from '@/domain/scan/enhance';
import { qualityReasons, type QualityMetrics } from '@/domain/scan/metrics';
import type { ScanQualityReport } from '@/domain/scan/quality';
import { enhanceImage, qualityMetrics, scanQuality } from '@/services/image';
import { storage } from '@/services/storage';
import { Button, SegmentedControl, Sheet, Toggle } from '@/ui';
import { useBlobUrl } from './useBlobUrl';

type Analysis =
  | { readonly status: 'analyzing' }
  | { readonly status: 'failed' }
  | {
      readonly status: 'ready';
      readonly blob: Blob;
      readonly report: ScanQualityReport;
      readonly metrics: QualityMetrics;
    };

/** The enhanced copy for one set of options; stale once the options change. */
interface Result {
  readonly options: EnhanceOptions;
  readonly blob: Blob;
  readonly url: string;
}

/** Sharpening amount when the user turns it on for a picture that did not need it. */
const MANUAL_SHARPEN = 0.5;
const PRESETS: readonly EnhancePreset[] = ['none', 'blackWhite', 'whiten'];

/**
 * enhance@2: grades the ORIGINAL (quality@2 reasons and fixes), starts from the steps its metrics
 * call for, re-renders on every toggle, and writes nothing until the user keeps the result.
 */
export function EnhanceSheet({
  fileName,
  cardLongSideMM,
  onKeep,
  onClose,
}: {
  readonly fileName: string;
  readonly cardLongSideMM: number;
  readonly onKeep: (enhanced: Blob) => void;
  readonly onClose: () => void;
}) {
  const t = useT();
  const original = useBlobUrl(fileName);
  const [analysis, setAnalysis] = useState<Analysis>({ status: 'analyzing' });
  const [options, setOptions] = useState<EnhanceOptions | undefined>(undefined);
  const [result, setResult] = useState<Result | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const stale = () => controller.signal.aborted;
    void (async () => {
      try {
        const blob = await storage().blobs.get(fileName);
        if (!blob) throw new Error('missing image');
        const [report, metrics] = await Promise.all([
          scanQuality(blob),
          qualityMetrics(blob, cardLongSideMM),
        ]);
        if (stale()) return;
        setAnalysis({ status: 'ready', blob, report, metrics });
        setOptions(defaultEnhanceOptions(metrics));
      } catch {
        if (!stale()) setAnalysis({ status: 'failed' });
      }
    })();
    return () => {
      controller.abort();
    };
  }, [fileName, cardLongSideMM]);

  const source = analysis.status === 'ready' ? analysis.blob : undefined;
  useEffect(() => {
    if (!source || !options) return;
    const controller = new AbortController();
    let url: string | undefined;
    void enhanceImage(source, options, { signal: controller.signal }).then(
      (blob) => {
        url = URL.createObjectURL(blob);
        setResult({ options, blob, url });
        setFailed(false);
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => {
      controller.abort();
      if (url !== undefined) URL.revokeObjectURL(url);
    };
  }, [source, options]);

  const current = result && result.options === options ? result : undefined;
  const busy = analysis.status === 'analyzing' || (options !== undefined && !current && !failed);
  const shown = result && !showOriginal ? result.url : original;
  const set = (patch: Partial<EnhanceOptions>) => {
    setOptions((prev) => prev && { ...prev, ...patch });
  };
  const suggestedSharpen =
    analysis.status === 'ready' ? defaultEnhanceOptions(analysis.metrics).sharpen : 0;
  const reasons = analysis.status === 'ready' ? qualityReasons(analysis.metrics) : [];

  return (
    <Sheet open onClose={onClose} title={t('enhance.title')} closeLabel={t('common.cancel')}>
      <div className="space-y-4 p-1">
        <p className="text-fg-muted">{t('enhance.subtitle')}</p>
        <button
          type="button"
          className="focus-ring relative flex h-80 w-full items-center justify-center overflow-hidden rounded-3xl bg-input"
          aria-label={t(showOriginal ? 'enhance.a11y.original' : 'enhance.a11y.enhanced')}
          disabled={!result}
          onClick={() => {
            setShowOriginal((v) => !v);
          }}
        >
          {shown ? <img src={shown} alt="" className="size-full object-cover" /> : null}
          {busy ? (
            <span
              role="status"
              className="absolute inset-x-0 bottom-0 bg-surface/80 py-2 text-sm text-fg-muted"
            >
              {t('enhance.processing')}
            </span>
          ) : null}
        </button>
        {analysis.status === 'failed' || failed ? (
          <p role="alert" className="text-sm text-warning">
            {t('enhance.failed')}
          </p>
        ) : null}
        {analysis.status === 'ready' && options ? (
          <>
            <section className="space-y-2" aria-label={t('enhance.grade')}>
              <div className="flex flex-wrap gap-2 text-sm">
                <span className="rounded-full bg-accent-soft px-3 py-1 text-accent">
                  {t('enhance.grade')}: {t(`enhance.grade.${analysis.report.overallGrade}`)}
                </span>
                {analysis.metrics.sharpnessMm !== undefined ? (
                  <span className="rounded-full bg-accent-soft px-3 py-1 text-accent">
                    {t('enhance.edgeWidth', {
                      mm: formatFixed(analysis.metrics.sharpnessMm, 2),
                    })}
                  </span>
                ) : null}
              </div>
              {reasons.length > 0 ? (
                <ul className="space-y-1 text-sm" aria-label={t('enhance.reasons')}>
                  {reasons.map((reason) => (
                    <li key={reason}>
                      <span className="font-semibold">{t(`enhance.reason.${reason}`)}</span>{' '}
                      <span className="text-fg-muted">{t(`enhance.fix.${reason}`)}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
            <section className="space-y-1">
              <Toggle
                label={t('enhance.step.levels')}
                checked={options.levels}
                onChange={(levels) => {
                  set({ levels });
                }}
              />
              <Toggle
                label={t('enhance.step.sharpen')}
                checked={options.sharpen > 0}
                onChange={(on) => {
                  set({ sharpen: on ? Math.max(suggestedSharpen, MANUAL_SHARPEN) : 0 });
                }}
              />
              <Toggle
                label={t('enhance.step.denoise')}
                checked={options.denoise}
                onChange={(denoise) => {
                  set({ denoise });
                }}
              />
            </section>
            <SegmentedControl
              label={t('enhance.preset')}
              options={PRESETS.map((value) => ({ value, label: t(`enhance.preset.${value}`) }))}
              value={options.preset}
              onChange={(preset) => {
                set({ preset });
              }}
            />
          </>
        ) : null}
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={onClose}>
            {t('enhance.discard')}
          </Button>
          <Button
            className="flex-1"
            disabled={!current}
            onClick={() => {
              if (current) onKeep(current.blob);
            }}
          >
            {t('enhance.keep')}
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
