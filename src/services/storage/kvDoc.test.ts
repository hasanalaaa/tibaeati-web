// @vitest-environment node
import 'fake-indexeddb/auto';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { DomainError } from '@/domain/errors';
import { TibaeatiDb } from './db';
import { createStorage } from './index';

let counter = 0;
const setup = () => createStorage(new TibaeatiDb(`kv-test-${String(++counter)}`));

const codeOf = async (promise: Promise<unknown>): Promise<string | undefined> => {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error instanceof DomainError ? error.error.code : String(error);
  }
};

/** Records as version 1 of the app wrote them. */
const V1 = {
  printers: {
    schemaVersion: 1,
    selectedProfileId: 'genericLaser',
    nickname: 'Office',
    calibrationOverrides: { genericLaser: { xMM: 0.4, yMM: -0.2, scaleX: 1.001, scaleY: 0.999 } },
    savedPrinters: [
      {
        id: 'p1',
        profileId: 'genericLaser',
        nickname: 'Office',
        calibration: { xMM: 0.4, yMM: -0.2, scaleX: 1.001, scaleY: 0.999 },
        createdAt: '2026-11-01T10:00:00.000Z',
      },
    ],
    activePrinterId: 'p1',
  },
  settings: { schemaVersion: 1, onboardingCompleted: true },
  journal: {
    schemaVersion: 1,
    lastCalibration: { profileId: 'genericLaser', date: '2026-11-02T10:00:00.000Z' },
  },
} as const;

describe('kv documents', () => {
  it('read v1 records and write them back unchanged in meaning', async () => {
    const s = setup();
    await s.db.kv.bulkPut(Object.entries(V1).map(([key, value]) => ({ key, value })));
    const printers = await s.printers.current();
    expect(printers.calibrationOverrides.genericLaser?.xMM).toBe(0.4);
    expect(printers.savedPrinters[0]?.nickname).toBe('Office');
    expect((await s.settings.current()).onboardingCompleted).toBe(true);
    expect(await s.journal.lastCalibration()).toEqual(V1.journal.lastCalibration);
    await s.printers.update((p) => p);
    expect((await s.printers.current()).activePrinterId).toBe('p1');
    expect(await s.newerKv()).toEqual([]);
  });

  it('keep a record from a newer app, read defaults and refuse to overwrite it', async () => {
    const s = setup();
    const future = { ...V1.printers, schemaVersion: 2, newField: true };
    await s.db.kv.put({ key: 'printers', value: future });
    expect((await s.printers.current()).savedPrinters).toEqual([]);
    expect(await codeOf(s.printers.update((p) => p))).toBe('newerVersion');
    expect((await s.db.kv.get('printers'))?.value).toEqual(future);
    expect(await s.db.kv.get('printers.corrupt')).toBeUndefined();
    expect(await s.newerKv()).toEqual(['printers']);
  });

  it.each([{ schemaVersion: 2 }, { schemaVersion: 1, pageMarginTop: -1 }])(
    'preserves a local lock when settings cannot be parsed %j',
    async (fields) => {
      const s = setup();
      const lock = {
        privacyLockEnabled: true,
        lockPinHash: 'hash',
        lockPinSalt: 'salt',
        privacyIdleLockMinutes: 2,
      };
      const value = { ...fields, ...lock };
      await s.db.kv.put({ key: 'settings', value });
      expect(await s.settings.current()).toMatchObject(lock);
      expect((await s.db.kv.get('settings'))?.value).toEqual(value);
      if (fields.schemaVersion === 1) expect(await s.settings.update((x) => x)).toMatchObject(lock);
      else expect(await codeOf(s.settings.update((x) => x))).toBe('newerVersion');
    },
  );

  it('still copy a damaged record aside before using defaults', async () => {
    const s = setup();
    await s.db.kv.put({ key: 'settings', value: { schemaVersion: 1, onboardingCompleted: 'yes' } });
    expect((await s.settings.current()).onboardingCompleted).toBe(false);
    expect((await s.db.kv.get('settings.corrupt'))?.value).toBeDefined();
  });
});

describe('backup version policy', () => {
  const archive = (manifestVersion: number, kv: unknown[] = []): Blob =>
    new Blob([
      zipSync({
        'manifest.json': strToU8(
          JSON.stringify({
            format: 'tibaeati-backup',
            version: manifestVersion,
            createdAt: '2026-11-29T10:00:00.000Z',
            appVersion: '9.0.0',
            scope: 'all',
          }),
        ),
        'projects.json': strToU8('[]'),
        'kv.json': strToU8(JSON.stringify(kv)),
      }),
    ] as BlobPart[]);

  it('refuses a newer backup format with "update the app", not "damaged"', async () => {
    const s = setup();
    expect(await codeOf(s.backup.importAll(archive(2), { mode: 'merge' }))).toBe('newerVersion');
  });

  it('refuses a current-format backup that carries a newer kv document', async () => {
    const s = setup();
    const kv = [{ key: 'journal', value: { schemaVersion: 5 } }];
    expect(await codeOf(s.backup.importAll(archive(1, kv), { mode: 'merge' }))).toBe(
      'newerVersion',
    );
  });

  it('round-trips v1 kv documents through a backup', async () => {
    const s = setup();
    await s.db.kv.bulkPut(Object.entries(V1).map(([key, value]) => ({ key, value })));
    const file = await s.backup.exportAll();
    const t = setup();
    await t.backup.importAll(file, { mode: 'replace' });
    expect((await t.printers.current()).calibrationOverrides).toEqual(
      V1.printers.calibrationOverrides,
    );
    expect(await t.journal.lastCalibration()).toEqual(V1.journal.lastCalibration);
  });
});
