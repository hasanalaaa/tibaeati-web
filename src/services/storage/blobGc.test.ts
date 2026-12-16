// @vitest-environment node
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { createCardEntry } from '@/domain/models/cardEntry';
import { createPrintProject } from '@/domain/models/printProject';
import { BLOB_GRACE_MS, EDITOR_LOCK, withEditorLock } from './blobGc';
import { TibaeatiDb } from './db';
import { createStorage } from './index';

let counter = 0;
let clock = Date.UTC(2026, 0, 1);
const now = (): Date => new Date(clock);
const setup = () => createStorage(new TibaeatiDb(`gc-test-${String(++counter)}`), { now });
const jpeg = (): Blob => new Blob([new Uint8Array(10).fill(7)], { type: 'image/jpeg' });

const projectUsing = (front: string) =>
  createPrintProject(
    {
      name: 'P',
      mode: 'unifiedOnly',
      cards: [createCardEntry({ kind: 'unified', order: 0, frontImageFileName: front })],
    },
    now(),
  );

describe('blob GC', () => {
  it('deletes a file only after it stayed unreferenced for the whole grace period', async () => {
    const s = setup();
    const used = await s.blobs.put(jpeg(), { mimeType: 'image/jpeg' });
    const orphan = await s.blobs.put(jpeg(), { mimeType: 'image/jpeg' });
    await s.projects.save(projectUsing(used));

    expect(await s.gc.sweep()).toEqual({ marked: 1, deleted: 0 });
    clock += BLOB_GRACE_MS - 1;
    expect(await s.gc.sweep()).toEqual({ marked: 1, deleted: 0 });
    clock += 1;
    expect(await s.gc.sweep()).toEqual({ marked: 0, deleted: 1 });
    expect(await s.blobs.has(orphan)).toBe(false);
    expect(await s.blobs.has(used)).toBe(true);
  });

  it('forgets the mark when a project starts using the file again', async () => {
    const s = setup();
    const name = await s.blobs.put(jpeg(), { mimeType: 'image/jpeg' });
    await s.gc.sweep();
    clock += BLOB_GRACE_MS - 1;
    await s.projects.save(projectUsing(name));
    expect(await s.gc.sweep()).toEqual({ marked: 0, deleted: 0 });
    clock += BLOB_GRACE_MS;
    expect(await s.gc.sweep()).toEqual({ marked: 0, deleted: 0 });
    expect(await s.blobs.has(name)).toBe(true);
  });

  it('keeps files named only in history snapshots or in unreadable records', async () => {
    const s = setup();
    const inHistory = await s.blobs.put(jpeg(), { mimeType: 'image/jpeg' });
    const inBroken = await s.blobs.put(jpeg(), { mimeType: 'image/jpeg' });
    const project = projectUsing(inHistory);
    await s.projects.save(project);
    const replacement = await s.blobs.put(jpeg(), { mimeType: 'image/jpeg' });
    await s.projects.save({
      ...project,
      cards: project.cards.map((card) => ({ ...card, frontImageFileName: replacement })),
    });
    await s.db.projects.put({ id: 'broken', updatedAt: 'x', mode: '??', note: inBroken });
    await s.gc.sweep();
    clock += BLOB_GRACE_MS * 2;
    expect(await s.gc.sweep()).toEqual({ marked: 0, deleted: 0 });
    expect(await s.blobs.has(inHistory)).toBe(true);
    expect(await s.blobs.has(inBroken)).toBe(true);
  });
});

describe('storage usage and backup age', () => {
  it('sums each project once per file, largest first, and records when this device backed up', async () => {
    const s = setup();
    const big = await s.blobs.put(new Blob([new Uint8Array(300)]), { mimeType: 'image/jpeg' });
    const small = await s.blobs.put(new Blob([new Uint8Array(20)]), { mimeType: 'image/jpeg' });
    const a = projectUsing(big);
    await s.projects.save({ ...a, name: 'A', cards: [...a.cards, ...a.cards] });
    await s.projects.save({ ...projectUsing(small), name: 'B' });
    expect((await s.projects.usage()).map((p) => [p.name, p.bytes])).toEqual([
      ['A', 300],
      ['B', 20],
    ]);
    expect(await s.backup.lastBackupAt()).toBeUndefined();
    await s.backup.exportAll();
    // DATA-B: a file only counts once it was saved or shared.
    expect(await s.backup.lastBackupAt()).toBeUndefined();
    await s.backup.markBackedUp();
    expect(await s.backup.lastBackupAt()).toBe(now().toISOString());
  });
});

describe('QA review: restore holds the editor lock', () => {
  it('runs the work inside a shared editor lock, so a sweep waits', async () => {
    const requests: { name: string; mode: string | undefined }[] = [];
    const locks = {
      request: (name: string, options: { mode?: string }, work: () => Promise<unknown>) => {
        requests.push({ name, mode: options.mode });
        return work();
      },
    };
    vi.stubGlobal('navigator', { locks });
    try {
      await expect(withEditorLock(() => Promise.resolve(7))).resolves.toBe(7);
      expect(requests).toEqual([{ name: EDITOR_LOCK, mode: 'shared' }]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

it('refuses destructive operations while another tab holds an editor lock', async () => {
  const s = createStorage(new TibaeatiDb('lock-busy'));
  const saved = await s.projects.save(
    createPrintProject({ name: 'Keep', mode: 'unifiedOnly' }, new Date()),
  );
  const archive = await s.backup.exportAll();
  vi.stubGlobal('navigator', {
    locks: {
      request: (_name: string, _options: unknown, run: (lock: null) => Promise<void>) => run(null),
    },
  });
  try {
    await expect(s.projects.delete(saved.id)).rejects.toThrow('storageBusy');
    await expect(s.backup.importAll(archive, { mode: 'replace' })).rejects.toThrow('storageBusy');
    expect(await s.projects.get(saved.id)).toEqual(saved);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('a destructive change waits briefly for a short holder, then reports busy', async () => {
  const s = createStorage(new TibaeatiDb('lock-wait'));
  const saved = await s.projects.save(
    createPrintProject({ name: 'Gone', mode: 'unifiedOnly' }, new Date()),
  );
  const seen: { ifAvailable?: boolean; signal?: AbortSignal }[] = [];
  vi.stubGlobal('navigator', {
    locks: {
      request: (
        _name: string,
        options: { ifAvailable?: boolean; signal?: AbortSignal },
        run: (lock: object) => Promise<void>,
      ) => {
        seen.push(options);
        // The holder (this tab's closing editor) lets go after 50 ms.
        return new Promise((r) => setTimeout(r, 50)).then(() => run({}));
      },
    },
  });
  try {
    await s.projects.delete(saved.id);
    expect(await s.projects.get(saved.id)).toBeUndefined();
    expect(seen[0]?.ifAvailable).toBeUndefined();
    expect(seen[0]?.signal).toBeInstanceOf(AbortSignal);
  } finally {
    vi.unstubAllGlobals();
  }
  vi.stubGlobal('navigator', {
    locks: {
      request: () => Promise.reject(new DOMException('waited', 'TimeoutError')),
    },
  });
  try {
    const kept = await s.projects.save(
      createPrintProject({ name: 'Kept', mode: 'unifiedOnly' }, new Date()),
    );
    await expect(s.projects.delete(kept.id)).rejects.toThrow('storageBusy');
  } finally {
    vi.unstubAllGlobals();
  }
});
