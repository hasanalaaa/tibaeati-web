import { DomainError } from '@/domain/errors';
import { markBusy } from '@/services/busy';
import type { TibaeatiDb } from './db';

/** kv row with `{ [fileName]: ISO time first seen unreferenced }`. Device-local, never backed up. */
export const BLOB_GC_KEY = 'blobGc';
/** An unreferenced file survives this long, so drafts, undo and half-finished flows keep theirs. */
export const BLOB_GRACE_MS = 7 * 24 * 60 * 60 * 1_000;
/** Held (shared) by every open editor; the sweep runs only when it can take it exclusively. */
export const EDITOR_LOCK = 'tibaeati-editor';

/** Same shape as `isSafeBlobFileName`, unanchored, to find names inside record JSON. */
const MENTIONED_NAME = /[A-Za-z0-9][A-Za-z0-9_-]{0,119}\.(?:jpg|png|webp|heic|pdf)/g;

/** Every stored-file name a record mentions anywhere, readable or not. */
export function mentionedBlobNames(raw: unknown): Set<string> {
  const names = new Set<string>();
  for (const match of JSON.stringify(raw).matchAll(MENTIONED_NAME)) names.add(match[0]);
  return names;
}

export interface SweepResult {
  readonly marked: number;
  readonly deleted: number;
}

/**
 * Marks files no project or history snapshot references, and deletes those marked longer than the
 * grace period. Everything happens in one transaction, so a project saved meanwhile either commits
 * first (its files are seen as referenced) or waits for the sweep to finish.
 */
export function createBlobGc(db: TibaeatiDb, now: () => Date = () => new Date()) {
  return {
    async sweep(): Promise<SweepResult> {
      return db.transaction('rw', db.projects, db.projectVersions, db.blobs, db.kv, async () => {
        const names = (await db.blobs.toCollection().primaryKeys()).map(String);
        if (names.length === 0) {
          await db.kv.delete(BLOB_GC_KEY);
          return { marked: 0, deleted: 0 };
        }
        // Any stored name mentioned anywhere in a project or snapshot counts, readable or not:
        // no schema field can be missed, and a damaged record keeps its files for recovery.
        const used = new Set<string>();
        const visit = (raw: unknown): void => {
          for (const match of JSON.stringify(raw).matchAll(MENTIONED_NAME)) used.add(match[0]);
        };
        await db.projects.each(visit);
        await db.projectVersions.each((v) => {
          visit(v.record);
        });
        const orphans = names.filter((name) => !used.has(name));

        const before = ((await db.kv.get(BLOB_GC_KEY))?.value ?? {}) as Record<string, unknown>;
        const at = now();
        const marks: Record<string, string> = {};
        const doomed: string[] = [];
        for (const name of orphans) {
          const seen = before[name];
          const since = typeof seen === 'string' ? Date.parse(seen) : NaN;
          if (Number.isFinite(since) && at.getTime() - since >= BLOB_GRACE_MS) doomed.push(name);
          else marks[name] = Number.isFinite(since) ? (seen as string) : at.toISOString();
        }
        await db.blobs.bulkDelete(doomed);
        await db.kv.put({ key: BLOB_GC_KEY, value: marks });
        return { marked: Object.keys(marks).length, deleted: doomed.length };
      });
    },
  };
}

/**
 * Runs one sweep unless an editor is open in any tab. Without Web Locks (very old browsers) it
 * skips: the cost of keeping a few orphan files is lower than deleting one an open editor needs.
 */
export async function sweepWhenIdle(
  gc: ReturnType<typeof createBlobGc>,
): Promise<SweepResult | undefined> {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  if (!locks) return undefined;
  return locks.request(EDITOR_LOCK, { mode: 'exclusive', ifAvailable: true }, (lock) =>
    lock ? gc.sweep() : undefined,
  );
}

/**
 * QA review: work that writes files before the records that use them (a backup restore) holds the
 * editor lock too, so a sweep in another tab never sees those files as unused in between.
 */
export async function withEditorLock<T>(work: () => Promise<T>): Promise<T> {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  if (!locks) return work();
  return locks.request(EDITOR_LOCK, { mode: 'shared' }, work);
}

// Destructive storage changes must not remove images held by an editor, backup or GC.
// Wait a moment for short holders (this tab's own closing editor flushing its last save, a
// start-up sweep), then fail rather than queue behind a tab that stays open.
export const EXCLUSIVE_WAIT_MS = 2000;
let exclusive = false;
export async function withExclusiveStorage<T>(work: () => Promise<T>): Promise<T> {
  const busy = () => new DomainError({ code: 'storageBusy' });
  if (exclusive) throw busy();
  exclusive = true;
  const release = markBusy();
  try {
    const locks = (globalThis.navigator as Partial<Navigator> | undefined)?.locks;
    if (!locks) return await work();
    const timeout = (AbortSignal as Partial<typeof AbortSignal>).timeout;
    const wait =
      typeof timeout === 'function'
        ? { signal: timeout.call(AbortSignal, EXCLUSIVE_WAIT_MS) }
        : { ifAvailable: true };
    try {
      return await locks.request(EDITOR_LOCK, { mode: 'exclusive', ...wait }, (lock) => {
        if (!lock) throw busy();
        return work();
      });
    } catch (error) {
      // The wait ran out (TimeoutError) or was cut (AbortError) before the lock was granted.
      if (
        error instanceof DOMException &&
        (error.name === 'TimeoutError' || error.name === 'AbortError')
      )
        throw busy();
      throw error;
    }
  } finally {
    exclusive = false;
    release();
  }
}
