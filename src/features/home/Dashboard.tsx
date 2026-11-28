import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { useI18n } from '@/app/i18n';
import { calibrationStatus, printerDisplayName, resumeTarget } from '@/domain/dashboard';
import type { ResumeCandidate } from '@/domain/dashboard';
import type { CalibrationRecord } from '@/domain/models/journal';
import { activePrinter } from '@/domain/models/printerState';
import type { SavedPrinter } from '@/domain/models/printerState';
import { isPrinterProfileId, printerTitleKey } from '@/domain/printers/profiles';
import { relativeTime } from '@/lib/relativeTime';
import { storage } from '@/services/storage';
import { Card } from '@/ui';

interface DashboardData {
  readonly printer: SavedPrinter | undefined;
  readonly calibration: CalibrationRecord | undefined;
  readonly resume: ResumeCandidate | undefined;
}

/** HomeDashboardViewModel: printer status and the resume card, refreshed on every visit. */
export function Dashboard() {
  const { t, language } = useI18n();
  const [data, setData] = useState<DashboardData | undefined>(undefined);

  useEffect(() => {
    let live = true;
    const load = async () => {
      const store = storage();
      const [printers, calibration, listing] = await Promise.all([
        store.printers.current(),
        store.journal.lastCalibration(),
        store.projects.list(),
      ]);
      return {
        printer: activePrinter(printers),
        calibration,
        resume: resumeTarget(listing.projects),
      };
    };
    // Advisory only: a storage failure leaves the dashboard out rather than breaking Home.
    load().then(
      (loaded) => {
        if (live) setData(loaded);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);

  if (!data) return null;
  const now = new Date();
  const { printer, calibration, resume } = data;
  const profileId =
    printer && isPrinterProfileId(printer.profileId) ? printer.profileId : undefined;
  const status = calibrationStatus(calibration, now);

  return (
    <div className="mb-5 grid gap-3 sm:grid-cols-2">
      <section aria-labelledby="home-printer" className="space-y-1">
        <h2 id="home-printer" className="text-xs font-semibold text-fg-muted">
          {t('home.printerStatus')}
        </h2>
        <Card className="space-y-2">
          <p className="truncate font-bold">
            {printer && profileId
              ? printerDisplayName(printer.nickname, t(printerTitleKey(profileId)))
              : t('home.printer.none')}
          </p>
          <p
            className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${
              status === 'stale'
                ? 'bg-warning-soft text-warning'
                : status === 'fresh'
                  ? 'bg-success-soft text-success'
                  : 'bg-input text-fg-muted'
            }`}
          >
            {status === 'none'
              ? t('home.cal.none')
              : status === 'stale'
                ? t('home.cal.stale')
                : t('home.cal.last', {
                    relative: relativeTime(calibration?.date ?? now.toISOString(), now, language),
                  })}
          </p>
        </Card>
      </section>
      <section aria-labelledby="home-resume" className="space-y-1">
        <h2 id="home-resume" className="text-xs font-semibold text-fg-muted">
          {t('home.resume')}
        </h2>
        {resume ? (
          <Link
            href={`/project/${resume.id}`}
            className="focus-ring block rounded-lg text-inherit no-underline"
          >
            <Card interactive className="space-y-1">
              <p className="truncate font-bold">
                {resume.name === '' ? t('project.untitled') : resume.name}
              </p>
              <p className="text-sm text-fg-muted">
                {t('home.resume.updated', {
                  relative: relativeTime(resume.updatedAt, now, language),
                })}
              </p>
            </Card>
          </Link>
        ) : (
          <Card>
            <p className="font-bold">{t('home.resume.empty.title')}</p>
            <p className="text-sm text-fg-muted">{t('home.resume.empty.body')}</p>
          </Card>
        )}
      </section>
    </div>
  );
}
