import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { useT } from '@/app/i18n';
import { REMINDER_SNOOZE_MS, backupReminder } from '@/domain/backupReminder';
import type { Reminder } from '@/domain/backupReminder';
import { isInstalledApp, storage, storageStatus } from '@/services/storage';
import { Button } from '@/ui';

const SNOOZE_KEY = 'tibaeati.backupReminderSnoozedUntil';

function snoozedUntil(): string | undefined {
  try {
    return localStorage.getItem(SNOOZE_KEY) ?? undefined;
  } catch {
    return undefined; // blocked storage: the reminder simply cannot be snoozed
  }
}

async function load(): Promise<Reminder | undefined> {
  const store = storage();
  const [status, listing, lastBackupAt] = await Promise.all([
    storageStatus(),
    store.projects.list(),
    store.backup.lastBackupAt(),
  ]);
  return backupReminder({
    installed: isInstalledApp(),
    persisted: status.persisted,
    projectCount: listing.projects.length,
    projectUpdatedAt: listing.projects.map((p) => p.updatedAt),
    lastBackupAt,
    snoozedUntil: snoozedUntil(),
    now: new Date(),
  });
}

/** DATA-2: the browser may delete everything; say so while there is unsaved work to protect. */
export function BackupReminder() {
  const t = useT();
  const [, navigate] = useLocation();
  const [reminder, setReminder] = useState<Reminder | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void load()
      .then((next) => {
        if (live) setReminder(next);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  if (!reminder) return null;

  const snooze = () => {
    try {
      localStorage.setItem(SNOOZE_KEY, new Date(Date.now() + REMINDER_SNOOZE_MS).toISOString());
    } catch {
      // Blocked storage: hide it for this visit only.
    }
    setReminder(undefined);
  };

  return (
    <section
      aria-labelledby="backup-reminder-title"
      className="relative mb-4 rounded-lg border border-warning/40 bg-surface-strong p-4 text-sm shadow-md"
    >
      <h2 id="backup-reminder-title" className="font-bold">
        {t('home.backup.title')}
      </h2>
      <p className="mt-1">{t('home.backup.body', { count: reminder.unbackedProjects })}</p>
      <p className="mt-1 text-fg-muted">{t('home.backup.install')}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button onClick={() => navigate('/settings')}>{t('home.backup.now')}</Button>
        <Button variant="secondary" onClick={snooze}>
          {t('home.backup.later')}
        </Button>
      </div>
    </section>
  );
}
