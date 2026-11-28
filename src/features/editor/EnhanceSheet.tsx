import { useEffect, useState } from 'react';
import { useT } from '@/app/i18n';
import { formatFixed } from '@/domain/format';
import { suggestionIDs } from '@/domain/scan/quality';
import type { ScanQualityReport } from '@/domain/scan/quality';
import { enhanceImage, scanQuality } from '@/services/image';
import { storage } from '@/services/storage';
import { Button, Sheet } from '@/ui';
import { useBlobUrl } from './useBlobUrl';

type Run =
  | { readonly status: 'processing' }
  | { readonly status: 'failed' }
  | {
      readonly status: 'done';
      readonly blob: Blob;
      readonly url: string;
      readonly report: ScanQualityReport;
    };

/**
 * ImageEnhancementSheet: enhances once on open, grades the ORIGINAL (like Swift), and writes
 * nothing until the user keeps the result.
 */
export function EnhanceSheet({
  fileName,
  onKeep,
  onClose,
}: {
  readonly fileName: string;
  readonly onKeep: (enhanced: Blob) => void;
  readonly onClose: () => void;
}) {
  const t = useT();
  const original = useBlobUrl(fileName);
  const [run, setRun] = useState<Run>({ status: 'processing' });
  const [showOriginal, setShowOriginal] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    // A function, so the check is re-evaluated after each await (narrowing would freeze it).
    const stale = () => controller.signal.aborted;
    let url: string | undefined;
    void (async () => {
      try {
        const blob = await storage().blobs.get(fileName);
        if (!blob) throw new Error('missing image');
        const enhanced = await enhanceImage(blob);
        const report = await scanQuality(blob);
        if (stale()) return;
        url = URL.createObjectURL(enhanced);
        setRun({ status: 'done', blob: enhanced, url, report });
      } catch {
        if (!stale()) setRun({ status: 'failed' });
      }
    })();
    return () => {
      controller.abort();
      if (url !== undefined) URL.revokeObjectURL(url);
    };
  }, [fileName]);

  const shown = run.status === 'done' && !showOriginal ? run.url : original;

  return (
    <Sheet open onClose={onClose} title={t('enhance.title')} closeLabel={t('common.cancel')}>
      <div className="space-y-4 p-1">
        <p className="text-fg-muted">{t('enhance.subtitle')}</p>
        <button
          type="button"
          className="focus-ring flex h-80 w-full items-center justify-center overflow-hidden rounded-3xl bg-input"
          aria-label={t(showOriginal ? 'enhance.a11y.original' : 'enhance.a11y.enhanced')}
          disabled={run.status !== 'done'}
          onClick={() => {
            setShowOriginal((v) => !v);
          }}
        >
          {run.status === 'processing' ? (
            <span role="status" className="text-fg-muted">
              {t('enhance.processing')}
            </span>
          ) : run.status === 'done' && shown ? (
            <img src={shown} alt="" className="size-full object-cover" />
          ) : null}
        </button>
        {run.status === 'failed' ? (
          <p role="alert" className="text-sm text-warning">
            {t('enhance.failed')}
          </p>
        ) : null}
        {run.status === 'done' ? (
          <section className="space-y-2" aria-label={t('enhance.grade')}>
            <div className="flex flex-wrap gap-2 text-sm">
              <span className="rounded-full bg-accent-soft px-3 py-1 text-accent">
                {t('enhance.grade')}: {t(`enhance.grade.${run.report.overallGrade}`)}
              </span>
              <span className="rounded-full bg-accent-soft px-3 py-1 text-accent">
                {t('enhance.sharpness')} {formatFixed(run.report.sharpnessScore * 100, 0)}%
              </span>
            </div>
            {suggestionIDs(run.report).map((id) => (
              <p key={id} className="text-sm text-fg-muted">
                <span aria-hidden>💡 </span>
                {t(`enhance.suggest.${id}`)}
              </p>
            ))}
          </section>
        ) : null}
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={onClose}>
            {t('enhance.discard')}
          </Button>
          <Button
            className="flex-1"
            disabled={run.status !== 'done'}
            onClick={() => {
              if (run.status === 'done') onKeep(run.blob);
            }}
          >
            {t('enhance.keep')}
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
