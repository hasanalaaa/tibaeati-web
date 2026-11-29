import { describe, expect, it } from 'vitest';
import { BACKUP_STALE_MS, backupReminder } from './backupReminder';
import type { ReminderInput } from './backupReminder';

const now = new Date('2026-11-29T12:00:00.000Z');
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
const base: ReminderInput = {
  installed: false,
  persisted: false,
  projectCount: 2,
  projectUpdatedAt: [ago(1_000), ago(2_000)],
  lastBackupAt: undefined,
  snoozedUntil: undefined,
  now,
};

describe('backupReminder', () => {
  it('warns a browser user who has projects and no backup', () => {
    expect(backupReminder(base)).toEqual({ atRisk: true, unbackedProjects: 2 });
  });

  it('stays quiet when installed with persistent storage, or with nothing to lose', () => {
    expect(backupReminder({ ...base, installed: true, persisted: true })).toBeUndefined();
    expect(backupReminder({ ...base, projectCount: 0, projectUpdatedAt: [] })).toBeUndefined();
  });

  it('waits 14 days after a backup unless five projects changed since', () => {
    const recent = { ...base, lastBackupAt: ago(BACKUP_STALE_MS - 60_000) };
    expect(backupReminder({ ...recent, projectUpdatedAt: [ago(1_000)] })).toBeUndefined();
    expect(
      backupReminder({ ...recent, projectCount: 5, projectUpdatedAt: Array(5).fill(ago(1_000)) }),
    ).toEqual({ atRisk: true, unbackedProjects: 5 });
    expect(backupReminder({ ...base, lastBackupAt: ago(BACKUP_STALE_MS) })).toEqual({
      atRisk: true,
      unbackedProjects: 2,
    });
  });

  it('says nothing when every project is already in the last backup, or while snoozed', () => {
    expect(
      backupReminder({ ...base, lastBackupAt: ago(500), projectUpdatedAt: [ago(1_000)] }),
    ).toBeUndefined();
    expect(backupReminder({ ...base, snoozedUntil: ago(-60_000) })).toBeUndefined();
  });
});
