// @vitest-environment node
import 'fake-indexeddb/auto';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { createCardEntry } from '@/domain/models/cardEntry';
import { createPrintProject } from '@/domain/models/printProject';
import { TibaeatiDb } from './db';
import { createBackup } from './backup';
import { createStorage } from './index';
import { appErrorOf } from '@/domain/errors';

let ids = 0;
const newId = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`;
let tick = 0;
const clock = () => new Date(Date.UTC(2026, 0, 1, 0, 0, ++tick));

it('QA-S2: importing a shared project never overwrites a file another project uses', async () => {
  const s = createStorage(new TibaeatiDb('qa-ow'), { now: clock, newId });
  const file = await s.blobs.put(new Blob([new Uint8Array(10).fill(7)]), {
    mimeType: 'image/jpeg',
  });
  const p = createPrintProject(
    {
      name: 'mine',
      mode: 'unifiedOnly',
      cards: [createCardEntry({ kind: 'unified', order: 0, frontImageFileName: file }, newId)],
    },
    clock(),
    newId,
  );
  await s.projects.save(p);
  const backup = createBackup({ db: s.db, blobs: s.blobs, now: clock, newId });
  // Victim shares the project; the receiver swaps the image bytes and sends a "copy" back.
  const entries = unzipSync(new Uint8Array(await (await backup.exportProject(p.id)).arrayBuffer()));
  entries[`blobs/${file}`] = new Uint8Array(10).fill(9);
  const hostile = new Blob([zipSync(entries)]);
  const copyId = await backup.importProject(hostile);
  expect(copyId).not.toBe(p.id);
  const now = new Uint8Array(
    (await (await s.blobs.get(file))?.arrayBuffer()) ?? new ArrayBuffer(0),
  );
  // The original project still shows its own bytes (1.9.3 showed the edited ones).
  expect([...now]).toEqual(new Array(10).fill(7));
});

it('QA-S2: a merge restore keeps the local files of the projects it keeps', async () => {
  const s = createStorage(new TibaeatiDb('qa-ow2'), { now: clock, newId });
  const file = await s.blobs.put(new Blob([new Uint8Array(10).fill(7)]), {
    mimeType: 'image/jpeg',
  });
  const p = createPrintProject(
    {
      name: 'mine',
      mode: 'unifiedOnly',
      cards: [createCardEntry({ kind: 'unified', order: 0, frontImageFileName: file }, newId)],
    },
    clock(),
    newId,
  );
  await s.projects.save(p);
  const backup = createBackup({ db: s.db, blobs: s.blobs, now: clock, newId });
  const entries = unzipSync(new Uint8Array(await (await backup.exportAll()).arrayBuffer()));
  entries['projects.json'] = strToU8('[]');
  entries[`blobs/${file}`] = new Uint8Array(10).fill(9);
  const r = await backup.importAll(new Blob([zipSync(entries)]), { mode: 'merge' });
  expect(r.projects).toBe(0);
  const now = new Uint8Array(
    (await (await s.blobs.get(file))?.arrayBuffer()) ?? new ArrayBuffer(0),
  );
  expect([...now]).toEqual(new Array(10).fill(7));
});

it('replace preserves the device lock and a referenced local image absent from the archive', async () => {
  const s = createStorage(new TibaeatiDb('partial-replace'), { now: clock, newId });
  const file = await s.blobs.put(new Blob([new Uint8Array([7])]), { mimeType: 'image/jpeg' });
  const p = createPrintProject(
    {
      name: 'Keep',
      mode: 'unifiedOnly',
      cards: [createCardEntry({ kind: 'unified', order: 0, frontImageFileName: file }, newId)],
    },
    clock(),
    newId,
  );
  await s.projects.save(p);
  const archive = unzipSync(new Uint8Array(await (await s.backup.exportAll()).arrayBuffer()));
  const { ['blobs/' + file]: _missing, ...partial } = archive;
  await s.settings.update((x) => ({ ...x, privacyLockEnabled: true, lockCredentialId: 'local' }));
  await s.backup.importAll(new Blob([zipSync(partial)]), { mode: 'replace' });
  expect(await s.blobs.has(file)).toBe(true);
  expect(await s.settings.current()).toMatchObject({
    privacyLockEnabled: true,
    lockCredentialId: 'local',
  });
});

it('a failed replace rolls back changed image bytes together with records', async () => {
  const s = createStorage(new TibaeatiDb('atomic-replace'), { now: clock, newId });
  const file = await s.blobs.put(new Blob([new Uint8Array([7])]), { mimeType: 'image/jpeg' });
  await s.projects.save(createPrintProject({ name: 'Keep', mode: 'unifiedOnly' }, clock(), newId));
  const archive = unzipSync(new Uint8Array(await (await s.backup.exportAll()).arrayBuffer()));
  archive['blobs/' + file] = new Uint8Array([9]);
  const changed = new Blob([zipSync(archive)]);
  const fault = vi.spyOn(s.db.projects, 'put').mockRejectedValueOnce(new Error('disk full'));
  await expect(s.backup.importAll(changed, { mode: 'replace' })).rejects.toThrow('disk full');
  fault.mockRestore();
  const bytes = async () =>
    new Uint8Array((await s.db.blobs.get(file))?.bytes ?? new ArrayBuffer(0));
  expect(await bytes()).toEqual(new Uint8Array([7]));
  expect(await s.db.blobs.count()).toBe(1);
  await s.backup.importAll(changed, { mode: 'replace' });
  expect(await bytes()).toEqual(new Uint8Array([9]));
  expect(await s.db.blobs.count()).toBe(1);
});

it('a full backup survives an unused file vanishing mid-export, not a used one', async () => {
  const s = createStorage(new TibaeatiDb('vanish-export'), { now: clock, newId });
  const used = await s.blobs.put(new Blob([new Uint8Array([1])]), { mimeType: 'image/jpeg' });
  const orphan = await s.blobs.put(new Blob([new Uint8Array([2])]), { mimeType: 'image/jpeg' });
  await s.projects.save(
    createPrintProject(
      {
        name: 'Keep',
        mode: 'unifiedOnly',
        cards: [createCardEntry({ kind: 'unified', order: 0, frontImageFileName: used }, newId)],
      },
      clock(),
      newId,
    ),
  );
  const real = s.db.blobs.get.bind(s.db.blobs);
  const gone = (name: string) =>
    vi
      .spyOn(s.db.blobs, 'get')
      .mockImplementation(((key: string) =>
        key === name ? Promise.resolve(undefined) : real(key)) as typeof s.db.blobs.get);
  const spy = gone(orphan);
  const archive = unzipSync(new Uint8Array(await (await s.backup.exportAll()).arrayBuffer()));
  expect(Object.keys(archive)).toContain(`blobs/${used}`);
  spy.mockRestore();
  gone(used);
  const failure: unknown = await s.backup.exportAll().catch((e: unknown) => e);
  expect(appErrorOf(failure)?.code).toBe('readFailed');
});
