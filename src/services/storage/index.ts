import type { NewId } from '@/domain/ids';
import { createBackup } from './backup';
import { createBlobGc } from './blobGc';
import { createBlobStore } from './blobStore';
import { getDb } from './db';
import { createJournalStore } from './journalStore';
import { KV_KEYS, parseKvValue } from './kvDoc';
import type { KvKey } from './kvDoc';
import { createPrinterStore } from './printerStore';
import { createProjectRepo } from './projectRepo';
import { createSettingsStore } from './settingsStore';

/** Wires every store to one database. Tests call this with their own `TibaeatiDb`. */
export function createStorage(
  db = getDb(),
  deps: { readonly now?: () => Date; readonly newId?: NewId } = {},
) {
  const blobs = createBlobStore(db, deps);
  const journal = createJournalStore(db, deps.now);
  const projects = createProjectRepo(db, { ...deps, journal });
  const printers = createPrinterStore(db, deps);
  const settings = createSettingsStore(db);
  const backup = createBackup({ db, blobs, ...deps });
  /** kv documents this device holds from a newer app version (kept, read as defaults). */
  async function newerKv(): Promise<KvKey[]> {
    const rows = await Promise.all(KV_KEYS.map((key) => db.kv.get(key)));
    return KV_KEYS.filter((key, i) => {
      const row = rows[i];
      if (row === undefined) return false;
      const parsed = parseKvValue(key, row.value);
      return !parsed.ok && parsed.reason === 'newerVersion';
    });
  }
  const gc = createBlobGc(db, deps.now);
  return { db, blobs, journal, projects, printers, settings, backup, newerKv, gc };
}

export type Storage = ReturnType<typeof createStorage>;

let shared: Storage | undefined;
/** The app-wide storage, created on first use. */
export const storage = (): Storage => (shared ??= createStorage());

export { createAutosaver, flushOnPageHide, AUTOSAVE_DELAY_MS } from './autosave';
export { EDITOR_LOCK, sweepWhenIdle, withEditorLock } from './blobGc';
export type { Autosaver } from './autosave';
export { isInstalledApp, requestPersistence, storageStatus } from './persistence';
export type { StorageStatus } from './persistence';
export { liveQuery } from 'dexie';
export type { ProjectListing, ProjectSummary, QuarantinedRecord, SaveOptions } from './projectRepo';
export type { ImportResult } from './backup';
