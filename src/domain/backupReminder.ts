/** A backup older than this, on a device that may evict the data, earns a reminder. */
export const BACKUP_STALE_MS = 14 * 24 * 60 * 60 * 1_000;
/** This many projects changed since the last backup also earn one. */
export const BACKUP_STALE_PROJECTS = 5;
/** "Later" hides the reminder this long. */
export const REMINDER_SNOOZE_MS = 7 * 24 * 60 * 60 * 1_000;

export interface ReminderInput {
  /** Running as an installed app (Home Screen / Dock / installed PWA). */
  readonly installed: boolean;
  /** `navigator.storage.persisted()`; undefined when the browser has no such API. */
  readonly persisted: boolean | undefined;
  readonly projectCount: number;
  /** updatedAt of every saved project, ISO. */
  readonly projectUpdatedAt: readonly string[];
  readonly lastBackupAt: string | undefined;
  readonly snoozedUntil: string | undefined;
  readonly now: Date;
}

export interface Reminder {
  /** The browser may delete the data: not installed, or storage not marked persistent. */
  readonly atRisk: boolean;
  /** Projects saved since the last backup (all of them when there is none). */
  readonly unbackedProjects: number;
}

/**
 * DATA-2: Safari deletes a site's data after weeks without a visit unless it is on the Home Screen,
 * and any browser may evict non-persistent storage. Warn only when that risk meets real unsaved work.
 */
export function backupReminder(input: ReminderInput): Reminder | undefined {
  const atRisk = !input.installed || input.persisted === false;
  if (!atRisk || input.projectCount === 0) return undefined;
  const now = input.now.getTime();
  if (input.snoozedUntil !== undefined && Date.parse(input.snoozedUntil) > now) return undefined;
  const last = input.lastBackupAt === undefined ? NaN : Date.parse(input.lastBackupAt);
  const unbackedProjects = Number.isFinite(last)
    ? input.projectUpdatedAt.filter((at) => Date.parse(at) > last).length
    : input.projectCount;
  if (unbackedProjects === 0) return undefined;
  const stale =
    !Number.isFinite(last) ||
    now - last >= BACKUP_STALE_MS ||
    unbackedProjects >= BACKUP_STALE_PROJECTS;
  return stale ? { atRisk, unbackedProjects } : undefined;
}
