import { useState } from 'react';
import { useI18n } from '@/app/i18n';
import { recentErrors } from '@/services/diag';
// QA-U6: the barrel would pull the export renderer and QR code into the first download.
import { CANVAS_PIXEL_BUDGET } from '@/services/image/budget';
import { isInstalledApp, storage, storageStatus } from '@/services/storage';
import { Button, useToast } from '@/ui';
import { diagnosticReport } from './diagnosticReport';
import { Section } from './Section';

async function buildReport(language: string): Promise<string> {
  const store = storage();
  const [status, listing, files] = await Promise.all([
    storageStatus(),
    store.projects.list(),
    store.blobs.usage(),
  ]);
  return diagnosticReport({
    appVersion: __APP_VERSION__,
    userAgent: navigator.userAgent,
    installed: isInstalledApp(),
    persisted: status.persisted,
    usageBytes: status.usageBytes,
    quotaBytes: status.quotaBytes,
    projects: listing.projects.length,
    unreadableProjects: listing.quarantined.length,
    files: files.count,
    fileBytes: files.bytes,
    canvasPixelBudget: CANVAS_PIXEL_BUDGET,
    devicePixelRatio: window.devicePixelRatio,
    language,
    errors: recentErrors(),
    now: new Date(),
  });
}

/** Settings → "Copy diagnostic report": what support needs, with nothing personal in it. */
export function DiagnosticsSection() {
  const { t, language } = useI18n();
  const toast = useToast();
  const [report, setReport] = useState<string | undefined>(undefined);

  async function copy(): Promise<void> {
    const text = await buildReport(language);
    setReport(text);
    try {
      await navigator.clipboard.writeText(text);
      toast.show(t('settings.diagnostics.copied'));
    } catch {
      // Clipboard refused (permissions, insecure context): the text is shown below to copy by hand.
      toast.show(t('settings.diagnostics.copyByHand'));
    }
  }

  return (
    <Section title={t('settings.diagnostics')}>
      <p className="mb-3 text-fg-muted">{t('settings.diagnostics.body')}</p>
      <Button
        variant="secondary"
        onClick={() => {
          void copy();
        }}
      >
        {t('settings.diagnostics.copy')}
      </Button>
      {report === undefined ? null : (
        <textarea
          readOnly
          dir="ltr"
          aria-label={t('settings.diagnostics')}
          value={report}
          rows={10}
          className="mt-3 w-full rounded-md border border-border bg-input p-2 font-mono text-xs"
        />
      )}
    </Section>
  );
}
