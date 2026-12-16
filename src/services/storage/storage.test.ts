// @vitest-environment node
import 'fake-indexeddb/auto';
import { strToU8, zipSync } from 'fflate';
import { DomainError } from '@/domain/errors';
import { createCardEntry } from '@/domain/models/cardEntry';
import { createPrintProject } from '@/domain/models/printProject';
import { createAutosaver } from './autosave';
import { MAX_IMAGE_BYTES, MAX_PDF_BYTES } from './blobStore';
import { TibaeatiDb } from './db';
import { createBackup } from './backup';
import { encryptBackup, unlockBackup } from './backupCrypto';
import { createStorage } from './index';
import type { Storage } from './index';

let counter = 0;
let tick = 0;
let ids = 0;
const newId = (): string => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`;
const clock = (): Date => new Date(Date.UTC(2026, 0, 1, 0, 0, ++tick));

const setup = (): Storage =>
  createStorage(new TibaeatiDb(`test-${++counter}`), { now: clock, newId });

const jpeg = (size = 10): Blob => new Blob([new Uint8Array(size).fill(7)], { type: 'image/jpeg' });

function projectWith(files: string[], name = 'P'): ReturnType<typeof createPrintProject> {
  return createPrintProject(
    {
      name,
      mode: 'unifiedOnly',
      cards: files.map((f, order) =>
        createCardEntry({ kind: 'unified', order, frontImageFileName: f }, newId),
      ),
    },
    clock(),
    newId,
  );
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error instanceof DomainError ? error.error.code : `other:${String(error)}`;
  }
}

describe('projectRepo', () => {
  it('saves and loads an equal project, bumping updatedAt from the clock', async () => {
    const s = setup();
    const project = projectWith(['a.jpg']);
    const saved = await s.projects.save(project, { untitledName: 'Untitled' });
    expect(saved.updatedAt).not.toBe(project.updatedAt);
    expect(await s.projects.get(project.id)).toEqual(saved);
    expect(saved.cards).toEqual(project.cards);
  });

  it('lists summaries newest first and flags history', async () => {
    const s = setup();
    const a = await s.projects.save(projectWith([], 'A'));
    const b = await s.projects.save(projectWith([], 'B'));
    await s.projects.save({ ...a, name: 'A2' });
    const { projects, quarantined } = await s.projects.list();
    expect(quarantined).toEqual([]);
    expect(projects.map((p) => p.name)).toEqual(['A2', 'B']);
    expect(projects[0]?.hasPreviousVersion).toBe(true);
    expect(projects[1]?.hasPreviousVersion).toBe(false);
    expect(b.id).toBe(projects[1]?.id);
  });

  it('restores the previous version and makes the restore reversible', async () => {
    const s = setup();
    const v1 = await s.projects.save(projectWith([], 'one'));
    await s.projects.save({ ...v1, name: 'two' });
    const restored = await s.projects.restorePreviousVersion(v1.id);
    expect(restored.name).toBe('one');
    const back = await s.projects.restorePreviousVersion(v1.id);
    expect(back.name).toBe('two');
  });

  it('B4: a restore whose write fails keeps the snapshot and the current record', async () => {
    const s = setup();
    const v1 = await s.projects.save(projectWith([], 'one'));
    const v2 = await s.projects.save({ ...v1, name: 'two' });
    const put = vi.spyOn(s.db.projects, 'put').mockRejectedValueOnce(new Error('quota'));
    await expect(s.projects.restorePreviousVersion(v1.id)).rejects.toThrow('quota');
    put.mockRestore();
    expect(await s.db.projectVersions.where('projectId').equals(v1.id).count()).toBe(1);
    expect(await s.projects.get(v1.id)).toEqual(v2);
    expect((await s.projects.restorePreviousVersion(v1.id)).name).toBe('one');
  });

  it('keeps only the last 5 versions', async () => {
    const s = setup();
    let p = await s.projects.save(projectWith([], 'v0'));
    for (let i = 1; i <= 8; i += 1) p = await s.projects.save({ ...p, name: `v${i}` });
    expect(await s.db.projectVersions.where('projectId').equals(p.id).count()).toBe(5);
  });

  it('quarantines a corrupt record instead of deleting it', async () => {
    const s = setup();
    const ok = await s.projects.save(projectWith([], 'ok'));
    await s.db.projects.put({
      id: '11111111-1111-4111-8111-111111111111',
      updatedAt: '2026-01-01T00:00:00.000Z',
      mode: 'unifiedOnly',
      schemaVersion: 1,
      createdAt: 'not a date',
    });
    await s.db.projects.put({
      id: '22222222-2222-4222-8222-222222222222',
      updatedAt: '2026-01-01T00:00:00.000Z',
      mode: 'unifiedOnly',
      schemaVersion: 99,
    });
    const { projects, quarantined } = await s.projects.list();
    expect(projects.map((p) => p.id)).toEqual([ok.id]);
    expect(quarantined.map((q) => [q.id, q.reason])).toEqual(
      expect.arrayContaining([
        ['11111111-1111-4111-8111-111111111111', 'corrupt'],
        ['22222222-2222-4222-8222-222222222222', 'newerVersion'],
      ]),
    );
    expect(quarantined[0]?.error).not.toBe('');
    expect(await s.db.projects.count()).toBe(3);
    expect(await codeOf(s.projects.get('11111111-1111-4111-8111-111111111111'))).toBe(
      'corruptProject',
    );
  });

  it('delete removes blobs no other project references, keeps shared ones', async () => {
    const s = setup();
    const onlyA = await s.blobs.put(jpeg(), { mimeType: 'image/jpeg' });
    const shared = await s.blobs.put(jpeg(), { mimeType: 'image/jpeg' });
    const a = await s.projects.save(projectWith([onlyA, shared], 'A'));
    await s.projects.save(projectWith([shared], 'B'));
    await s.projects.delete(a.id);
    expect(await s.blobs.has(onlyA)).toBe(false);
    expect(await s.blobs.has(shared)).toBe(true);
    expect(await s.db.projectVersions.where('projectId').equals(a.id).count()).toBe(0);
  });

  it('duplicates with fresh ids and renames', async () => {
    const s = setup();
    const a = await s.projects.save(projectWith(['x.jpg'], 'Base'));
    const copy = await s.projects.duplicate(a.id, { copySuffix: 'Copy' });
    expect(copy.id).not.toBe(a.id);
    expect(copy.name).toBe('Base Copy');
    expect(copy.cards[0]?.id).not.toBe(a.cards[0]?.id);
    const renamed = await s.projects.rename(a.id, '  New​  name ');
    expect(renamed.name).toBe('New name');
  });
});

describe('blobStore', () => {
  it('stores under a generated safe name and reads it back', async () => {
    const s = setup();
    const name = await s.blobs.put(jpeg(5), { mimeType: 'image/jpeg' });
    expect(name).toMatch(/^[0-9a-f-]+\.jpg$/);
    expect((await s.blobs.get(name))?.size).toBe(5);
    expect(await s.blobs.usage()).toEqual({ count: 1, bytes: 5 });
    await s.blobs.delete(name);
    expect(await s.blobs.has(name)).toBe(false);
  });

  it('rejects unknown types, empty files and oversize files', async () => {
    const s = setup();
    expect(await codeOf(s.blobs.put(jpeg(), { mimeType: 'text/html' }))).toBe(
      'unsupportedFileType',
    );
    expect(await codeOf(s.blobs.put(new Blob([]), { mimeType: 'image/png' }))).toBe(
      'unsupportedFileType',
    );
    const big = { size: MAX_IMAGE_BYTES + 1 } as Blob;
    expect(await codeOf(s.blobs.put(big, { mimeType: 'image/png' }))).toBe('fileTooLarge');
    const bigPdf = { size: MAX_PDF_BYTES + 1 } as Blob;
    expect(await codeOf(s.blobs.put(bigPdf, { mimeType: 'application/pdf' }))).toBe('fileTooLarge');
    // Only the size matters to the limit check; the bytes are read when the row is written.
    const okPdf = {
      size: MAX_PDF_BYTES,
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(1)),
    } as unknown as Blob;
    expect(await codeOf(s.blobs.put(okPdf, { mimeType: 'image/png' }))).toBe(undefined);
  });
});

describe('kv stores', () => {
  it('printers: defaults, update, corrupt value is preserved', async () => {
    const s = setup();
    expect((await s.printers.current()).savedPrinters).toEqual([]);
    await s.printers.update((p) => ({
      ...p,
      selectedProfileId: 'brotherDCPT720DW',
      calibrationOverrides: { x: { xMM: 1, yMM: 2, scaleX: 1, scaleY: 1 } },
    }));
    expect((await s.printers.current()).selectedProfileId).toBe('brotherDCPT720DW');
    // A newer schemaVersion is not damage (kvDoc.test.ts); a wrong field type is.
    await s.db.kv.put({ key: 'printers', value: { schemaVersion: 1, calibrationOverrides: 7 } });
    expect((await s.printers.current()).selectedProfileId).toBeUndefined();
    expect(await s.db.kv.get('printers.corrupt')).toBeDefined();
  });

  it('journal records last project on save and calibration', async () => {
    const s = setup();
    const p = await s.projects.save(projectWith([], 'J'));
    await s.journal.recordCalibration('brotherDCPT720DW');
    expect((await s.journal.lastCalibration())?.profileId).toBe('brotherDCPT720DW');
    expect((await s.journal.lastProject())?.id).toBe(p.id);
  });

  it('settings default to the Swift values', async () => {
    const s = setup();
    expect(await s.settings.current()).toMatchObject({
      pageMarginTop: 8,
      privacyHideInSwitcher: true,
      onboardingCompleted: false,
    });
  });
});

describe('backup', () => {
  async function seeded(): Promise<{ s: Storage; id: string; file: string }> {
    const s = setup();
    const file = await s.blobs.put(jpeg(64), { mimeType: 'image/jpeg' });
    const p = await s.projects.save(projectWith([file], 'Backed up'));
    await s.printers.update((x) => ({ ...x, nickname: 'Office' }));
    return { s, id: p.id, file };
  }
  const backupOf = (s: Storage) => createBackup({ db: s.db, blobs: s.blobs, now: clock, newId });

  it('exports and imports everything (replace) including blobs and kv', async () => {
    const { s, id, file } = await seeded();
    const zip = await backupOf(s).exportAll();
    await s.projects.delete(id);
    await s.printers.update((x) => ({ ...x, nickname: 'changed' }));
    expect(await s.blobs.has(file)).toBe(false);
    const result = await backupOf(s).importAll(zip, { mode: 'replace' });
    expect(result).toEqual({ projects: 1, blobs: 1 });
    expect((await s.projects.get(id))?.name).toBe('Backed up');
    expect((await s.blobs.get(file))?.size).toBe(64);
    expect((await s.printers.current()).nickname).toBe('Office');
  });

  it('DATA-Q: a replace restore keeps quarantined records, their history and their files', async () => {
    const { s } = await seeded();
    const zip = await backupOf(s).exportAll();
    const theirFile = await s.blobs.put(jpeg(32), { mimeType: 'image/jpeg' });
    const future = {
      id: '33333333-3333-4333-8333-333333333333',
      updatedAt: '2026-01-01T00:00:00.000Z',
      mode: 'unifiedOnly',
      schemaVersion: 99,
      cards: [{ frontImageFileName: theirFile }],
    };
    await s.db.projects.put(future);
    await s.db.projectVersions.add({ projectId: future.id, savedAt: 'x', record: future });
    const result = await backupOf(s).importAll(zip, { mode: 'replace' });
    expect(result.projects).toBe(1);
    expect(await s.db.projects.get(future.id)).toEqual(future);
    expect(await s.db.projectVersions.where('projectId').equals(future.id).count()).toBe(1);
    expect(await s.blobs.has(theirFile)).toBe(true);
  });

  it('DATA-Q: a merge restore never overwrites an unreadable local record with the same id', async () => {
    const { s, id } = await seeded();
    const zip = await backupOf(s).exportAll();
    const broken = {
      id,
      updatedAt: '2030-01-01T00:00:00.000Z',
      mode: 'unifiedOnly',
      schemaVersion: 99,
    };
    await s.db.projects.put(broken);
    const result = await backupOf(s).importAll(zip, { mode: 'merge' });
    expect(result).toMatchObject({ projects: 0, keptUnreadable: 1 });
    expect(await s.db.projects.get(id)).toEqual(broken);
  });

  it('DATA-B: exporting alone does not count as a backup; markBackedUp does', async () => {
    const { s } = await seeded();
    await backupOf(s).exportAll();
    expect(await backupOf(s).lastBackupAt()).toBeUndefined();
    await backupOf(s).markBackedUp();
    expect(await backupOf(s).lastBackupAt()).toMatch(/^2026-/);
  });

  it('DATA-Z: one stored file over its own cap is refused while streaming', async () => {
    const s = setup();
    const huge = new Uint8Array(MAX_IMAGE_BYTES + 1);
    const zip = zipSync({
      'manifest.json': strToU8(
        JSON.stringify({
          format: 'tibaeati-backup',
          version: 1,
          createdAt: '2026-01-01T00:00:00.000Z',
          appVersion: 't',
          scope: 'all',
        }),
      ),
      'projects.json': strToU8('[]'),
      'kv.json': strToU8('[]'),
      'blobs/00000000-0000-4000-8000-000000000001.jpg': [huge, { level: 6 }],
    });
    expect(zip.byteLength).toBeLessThan(1_000_000);
    expect(
      await codeOf(backupOf(s).importAll(new Blob([zip.slice().buffer]), { mode: 'merge' })),
    ).toBe('invalidBackup');
  });

  it('never carries the app lock in a backup, and a restore keeps the device lock', async () => {
    const { s } = await seeded();
    await s.settings.update((x) => ({
      ...x,
      privacyLockEnabled: true,
      lockCredentialId: 'device-A',
      pageMarginTop: 12,
    }));
    const zip = await backupOf(s).exportAll();
    // Restore on a "device" without a lock: the margins come back, the lock does not.
    await s.settings.update(({ lockCredentialId: _id, ...x }) => ({
      ...x,
      privacyLockEnabled: false,
      pageMarginTop: 8,
    }));
    await backupOf(s).importAll(zip, { mode: 'replace' });
    const restored = await s.settings.current();
    expect(restored.pageMarginTop).toBe(12);
    expect(restored.privacyLockEnabled).toBe(false);
    expect(restored.lockCredentialId).toBeUndefined();
    // Restore on a device with its own PIN lock keeps that lock.
    await s.settings.update((x) => ({
      ...x,
      privacyLockEnabled: true,
      lockPinHash: 'h',
      lockPinSalt: 's',
    }));
    await backupOf(s).importAll(zip, { mode: 'replace' });
    expect(await s.settings.current()).toMatchObject({
      privacyLockEnabled: true,
      lockPinHash: 'h',
      lockPinSalt: 's',
    });
  });

  it('merge keeps newer local data and adds missing projects', async () => {
    const { s, id } = await seeded();
    const zip = await backupOf(s).exportAll();
    const local = await s.projects.get(id);
    if (!local) throw new Error('missing');
    await s.projects.save({ ...local, name: 'Local newer' });
    const other = await s.projects.save(projectWith([], 'Only local'));
    const result = await backupOf(s).importAll(zip, { mode: 'merge' });
    expect(result.projects).toBe(0);
    expect((await s.projects.get(id))?.name).toBe('Local newer');
    expect(await s.projects.get(other.id)).toBeDefined();
  });

  it('B5: counts projects whose files are missing on export and import, and still imports them', async () => {
    const { s } = await seeded();
    let none: number | undefined;
    await backupOf(s).exportAll({ onMissing: (n) => (none = n) });
    expect(none).toBeUndefined();
    const gone = await s.blobs.put(jpeg(16), { mimeType: 'image/jpeg' });
    const broken = await s.projects.save(projectWith([gone], 'Broken'));
    await s.db.blobs.delete(gone);
    let missing: number | undefined;
    const zip = await backupOf(s).exportAll({ onMissing: (n) => (missing = n) });
    expect(missing).toBe(1);
    const result = await backupOf(s).importAll(zip, { mode: 'replace' });
    expect(result).toEqual({ projects: 2, blobs: 1, missingFiles: 1 });
    expect((await s.projects.get(broken.id))?.name).toBe('Broken');
  });

  it('B5: a merge counts a file already on this device as present', async () => {
    const { s } = await seeded();
    const gone = await s.blobs.put(jpeg(16), { mimeType: 'image/jpeg' });
    const broken = await s.projects.save(projectWith([gone], 'Broken'));
    const row = await s.db.blobs.get(gone);
    if (!row) throw new Error('missing');
    await s.db.blobs.delete(gone);
    const zip = await backupOf(s).exportAll();
    await s.db.projects.delete(broken.id);
    expect(await backupOf(s).importAll(zip, { mode: 'merge' })).toEqual({
      projects: 1,
      blobs: 1,
      missingFiles: 1,
    });
    await s.db.projects.delete(broken.id);
    await s.db.blobs.put(row);
    expect(await backupOf(s).importAll(zip, { mode: 'merge' })).toEqual({ projects: 1, blobs: 1 });
  });

  it('exports and imports a single project as a copy when the id exists', async () => {
    const { s, id, file } = await seeded();
    const zip = await backupOf(s).exportProject(id);
    const copyId = await backupOf(s).importProject(zip);
    expect(copyId).not.toBe(id);
    expect((await s.projects.get(copyId))?.cards[0]?.frontImageFileName).toBe(file);
    expect(await codeOf(backupOf(s).importAll(zip, { mode: 'merge' }))).toBe('invalidBackup');
  });

  const evil = (name: string): Blob => {
    const manifest = JSON.stringify({
      format: 'tibaeati-backup',
      version: 1,
      createdAt: '2026-01-01T00:00:00.000Z',
      appVersion: '0',
    });
    return new Blob([
      zipSync({
        'manifest.json': strToU8(manifest),
        'projects.json': strToU8('[]'),
        'kv.json': strToU8('[]'),
        [name]: strToU8('x'),
      }),
    ]);
  };

  it.each([
    'blobs/../../evil.jpg',
    'blobs/a/b.jpg',
    '/etc/passwd',
    'blobs/..jpg',
    'blobs/evil.exe',
    'blobs/.hidden.jpg',
    'blobs\\evil.jpg',
    'other/file.json',
  ])('rejects zip-slip or unlisted entry %s', async (name) => {
    const s = setup();
    expect(await codeOf(backupOf(s).importAll(evil(name), { mode: 'replace' }))).toBe(
      'invalidBackup',
    );
    expect(await s.db.blobs.count()).toBe(0);
  });

  it('SEC-2 fuzz: a damaged backup restores or fails as invalidBackup, never otherwise', async () => {
    const { s } = await seeded();
    const zip = new Uint8Array(await (await backupOf(s).exportAll()).arrayBuffer());
    let seed = 20_261_205;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    for (let i = 0; i < 60; i += 1) {
      const damaged = zip.slice(0, i % 3 === 0 ? Math.floor(random() * zip.length) : zip.length);
      for (let f = 0; f < 1 + Math.floor(random() * 8); f += 1) {
        const at = Math.floor(random() * damaged.length);
        damaged[at] = Math.floor(random() * 256);
      }
      const code = await codeOf(backupOf(s).importAll(new Blob([damaged]), { mode: 'merge' }));
      // Any DomainError is a clean refusal; a TypeError or RangeError would be a parser bug.
      expect(code ?? '').not.toMatch(/^other:/);
    }
  });

  it('rejects garbage, a bad manifest and an invalid project; writes nothing', async () => {
    const { s } = await seeded();
    const b = backupOf(s);
    expect(
      await codeOf(b.importAll(new Blob([new Uint8Array(50).fill(1)]), { mode: 'replace' })),
    ).toBe('invalidBackup');
    const bad = new Blob([
      zipSync({
        'manifest.json': strToU8('{"format":"nope"}'),
        'projects.json': strToU8('[]'),
        'kv.json': strToU8('[]'),
      }),
    ]);
    expect(await codeOf(b.importAll(bad, { mode: 'replace' }))).toBe('invalidBackup');
    const badProject = new Blob([
      zipSync({
        'manifest.json': strToU8(
          '{"format":"tibaeati-backup","version":1,"createdAt":"2026-01-01T00:00:00.000Z","appVersion":"0"}',
        ),
        'projects.json': strToU8('[{"id":"x"}]'),
        'kv.json': strToU8('[]'),
      }),
    ]);
    expect(await codeOf(b.importAll(badProject, { mode: 'replace' }))).toBe('invalidBackup');
    expect(await s.db.projects.count()).toBe(1);
  });

  it('restore enforces the size limit and the file-name allow-list', async () => {
    const { s } = await seeded();
    const tooBig = { size: MAX_IMAGE_BYTES + 1 } as Blob;
    expect(await codeOf(s.blobs.restoreRow('abc.jpg', tooBig))).toBe('fileTooLarge');
    expect(await codeOf(s.blobs.restoreRow('../x.jpg', jpeg()))).toBe('invalidFileName');
  });
});

describe('DATA-1 encrypted backup', () => {
  const backupOf = (s: Storage) => createBackup({ db: s.db, blobs: s.blobs, now: clock, newId });
  const PASS = 'correct horse battery';

  async function drain(open: () => ReadableStream<Uint8Array>): Promise<Uint8Array> {
    const parts: Uint8Array[] = [];
    const reader = open().getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
    }
    return new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer());
  }
  const bytesOf = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
  const opened = async (file: Blob) => drain(await unlockBackup(file, PASS));

  it('round-trips through replace, asks for the passphrase and refuses a wrong one', async () => {
    const s = setup();
    const file = await s.blobs.put(jpeg(300), { mimeType: 'image/jpeg' });
    const p = await s.projects.save(projectWith([file], 'Secret'));
    const sealed = await backupOf(s).exportAll({ passphrase: PASS });
    expect(await backupOf(s).isEncrypted(sealed)).toBe(true);
    expect(new TextDecoder().decode(await bytesOf(sealed))).not.toContain('Secret');
    await s.projects.delete(p.id);
    const b = backupOf(s);
    expect(await codeOf(b.importAll(sealed, { mode: 'replace' }))).toBe('passphraseRequired');
    expect(await codeOf(b.importAll(sealed, { mode: 'replace', passphrase: 'nope' }))).toBe(
      'wrongPassphrase',
    );
    expect(await s.blobs.has(file)).toBe(false);
    const result = await b.importAll(sealed, { mode: 'replace', passphrase: PASS });
    expect(result).toEqual({ projects: 1, blobs: 1 });
    expect((await s.projects.get(p.id))?.name).toBe('Secret');
    expect((await s.blobs.get(file))?.size).toBe(300);
  }, 30_000);

  it('opens every plaintext size, including exact chunk multiples and empty', async () => {
    for (const size of [0, 1, 1_023, 1_024, 2_048, 5_000]) {
      const plain = Uint8Array.from({ length: size }, (_, i) => (i * 7) % 251);
      const sealed = await encryptBackup(new Blob([plain]), PASS, 1_024);
      expect(await opened(sealed)).toEqual(plain);
    }
  }, 30_000);

  it('refuses tampered, reordered, truncated and header-edited files', async () => {
    const plain = Uint8Array.from({ length: 3_500 }, (_, i) => i % 256);
    const sealed = await bytesOf(await encryptBackup(new Blob([plain]), PASS, 1_024));
    const header = 45;
    const sealedChunk = 1_024 + 16;
    const chunk = (i: number) =>
      sealed.slice(header + i * sealedChunk, header + (i + 1) * sealedChunk);
    const failure = async (bytes: Uint8Array): Promise<string | undefined> =>
      codeOf(opened(new Blob([bytes as Uint8Array<ArrayBuffer>])));
    const flipped = (at: number) => {
      const copy = sealed.slice();
      copy[at] = (copy[at] ?? 0) ^ 1;
      return copy;
    };
    // A changed byte in a later chunk.
    expect(await failure(flipped(header + 2 * sealedChunk + 5))).toBe('invalidBackup');
    // Chunks 1 and 2 swapped.
    const swapped = new Uint8Array(sealed);
    swapped.set(chunk(2), header + sealedChunk);
    swapped.set(chunk(1), header + 2 * sealedChunk);
    expect(await failure(swapped)).toBe('invalidBackup');
    // The final chunk dropped (cut on a chunk boundary), and a cut inside a chunk.
    expect(await failure(sealed.slice(0, header + 3 * sealedChunk))).toBe('invalidBackup');
    expect(await failure(sealed.slice(0, sealed.length - 7))).toBe('invalidBackup');
    // Header edits: version, iteration count, salt, nonce prefix, chunk size.
    for (const at of [12, 16, 20, 36, 44]) {
      expect(['invalidBackup', 'wrongPassphrase', 'newerVersion']).toContain(
        await failure(flipped(at)),
      );
    }
    // An absurd iteration count is refused before any key derivation.
    const slow = sealed.slice();
    new DataView(slow.buffer).setUint32(13, 0xffffffff);
    expect(await failure(slow)).toBe('invalidBackup');
    // Untouched, it still opens.
    expect(await opened(new Blob([sealed]))).toEqual(plain);
  }, 60_000);

  it('restores in batches: replace drops local files the backup lacks', async () => {
    const s = setup();
    const kept = await s.blobs.put(jpeg(40), { mimeType: 'image/jpeg' });
    await s.projects.save(projectWith([kept], 'Kept'));
    const zip = await backupOf(s).exportAll();
    const extra = await s.blobs.put(jpeg(50), { mimeType: 'image/jpeg' });
    await backupOf(s).importAll(zip, { mode: 'replace' });
    expect(await s.blobs.has(kept)).toBe(true);
    expect(await s.blobs.has(extra)).toBe(false);
  });
});

describe('autosaver', () => {
  it('debounces, keeps the latest value and flushes immediately', async () => {
    vi.useFakeTimers();
    const saved: number[] = [];
    const saver = createAutosaver<number>((v) => {
      saved.push(v);
      return Promise.resolve();
    }, 500);
    saver.schedule(1);
    await vi.advanceTimersByTimeAsync(300);
    saver.schedule(2);
    await vi.advanceTimersByTimeAsync(300);
    expect(saved).toEqual([]);
    await vi.advanceTimersByTimeAsync(300);
    expect(saved).toEqual([2]);
    saver.schedule(3);
    await saver.flush();
    expect(saved).toEqual([2, 3]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(saved).toEqual([2, 3]);
    vi.useRealTimers();
  });

  it('keeps saving after a failed save and retries the failed value on flush', async () => {
    const saved: number[] = [];
    let fail = true;
    const saver = createAutosaver<number>((v) => {
      if (fail) return Promise.reject(new Error('quota'));
      saved.push(v);
      return Promise.resolve();
    }, 500);
    saver.schedule(1);
    await expect(saver.flush()).rejects.toThrow('quota');
    fail = false;
    await saver.flush();
    expect(saved).toEqual([1]);
    saver.schedule(2);
    await saver.flush();
    expect(saved).toEqual([1, 2]);
  });

  it('drops a failed value once a newer one is scheduled', async () => {
    const saved: number[] = [];
    let fail = true;
    const saver = createAutosaver<number>((v) => {
      if (fail) return Promise.reject(new Error('quota'));
      saved.push(v);
      return Promise.resolve();
    }, 500);
    saver.schedule(1);
    await expect(saver.flush()).rejects.toThrow('quota');
    fail = false;
    saver.schedule(2);
    await saver.flush();
    expect(saved).toEqual([2]);
  });
});
