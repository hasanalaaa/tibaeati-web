import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { useI18n } from '@/app/i18n';
import { calibrationStatus, printerDisplayName, resumeTarget } from '@/domain/dashboard';
import type { ResumeCandidate } from '@/domain/dashboard';
import type { CalibrationRecord } from '@/domain/models/journal';
import { activePrinter } from '@/domain/models/printerState';
import type { SavedPrinter } from '@/domain/models/printerState';
import { PRINTER_PROFILES, isPrinterProfileId, printerTitleKey } from '@/domain/printers/profiles';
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
  const status = calibrationStatus(
    calibration,
    now,
    profileId !== undefined && PRINTER_PROFILES[profileId].measuredOn !== undefined,
  );

  const statusTone =
    status === 'stale'
      ? 'bg-warning-soft text-warning'
      : status === 'fresh' || status === 'profile'
        ? 'bg-success-soft text-success'
        : 'bg-input text-fg-muted';

  const label = 'block text-xs font-bold text-fg-subtle';
  const row = 'flex min-h-16 items-center gap-3 px-4 py-3';

  return (
    <Card className="rise relative divide-y divide-border p-0 shadow-md">
      <section
        aria-labelledby="home-printer"
        className="flex flex-col items-start gap-1.5 px-4 py-3"
      >
        <div className="w-full min-w-0">
          <h2 id="home-printer" className={label}>
            {t('home.printerStatus')}
          </h2>
          <p className="truncate font-extrabold">
            {printer && profileId
              ? printerDisplayName(printer.nickname, t(printerTitleKey(profileId)))
              : t('home.printer.none')}
          </p>
        </div>
        <p
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${statusTone}`}
        >
          <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
          {status === 'none'
            ? t('home.cal.none')
            : status === 'profile'
              ? t('home.cal.profile')
              : status === 'stale'
                ? t('home.cal.stale')
                : t('home.cal.last', {
                    relative: relativeTime(calibration?.date ?? now.toISOString(), now, language),
                  })}
        </p>
      </section>
      <section aria-labelledby="home-resume">
        {resume ? (
          <Link
            href={`/project/${resume.id}`}
            className={`focus-ring rounded-b-lg text-inherit no-underline transition-colors hover:bg-accent-soft/60 ${row}`}
          >
            <div className="min-w-0 flex-1">
              <h2 id="home-resume" className={label}>
                {t('home.resume')}
              </h2>
              <p className="truncate font-extrabold">
                {resume.name === '' ? t('project.untitled') : resume.name}
              </p>
              <p className="text-sm text-fg-muted">
                {t('home.resume.updated', {
                  relative: relativeTime(resume.updatedAt, now, language),
                })}
              </p>
            </div>
            <svg
              aria-hidden="true"
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="shrink-0 text-accent ltr:-scale-x-100"
            >
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </Link>
        ) : (
          <div className={row}>
            <div className="min-w-0 flex-1">
              <h2 id="home-resume" className={label}>
                {t('home.resume')}
              </h2>
              <p className="font-extrabold">{t('home.resume.empty.title')}</p>
              <p className="text-sm text-fg-muted">{t('home.resume.empty.body')}</p>
            </div>
          </div>
        )}
      </section>
    </Card>
  );
}
