// @vitest-environment node
import 'fake-indexeddb/auto';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { createCardEntry } from '@/domain/models/cardEntry';
import { createPrintProject } from '@/domain/models/printProject';
import { TibaeatiDb } from './db';
import { createBackup } from './backup';
import { createStorage } from './index';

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
