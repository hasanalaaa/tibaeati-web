import type { z } from 'zod';
import { DomainError } from '@/domain/errors';
import {
  APP_SETTINGS_SCHEMA_VERSION,
  AppSettingsSchema,
  defaultAppSettings,
} from '@/domain/models/appSettings';
import { JOURNAL_SCHEMA_VERSION, JournalSchema, defaultJournal } from '@/domain/models/journal';
import {
  PRINTER_STATE_SCHEMA_VERSION,
  PrinterStateSchema,
  defaultPrinterState,
} from '@/domain/models/printerState';
import type { TibaeatiDb } from './db';
import { migrateRecord } from './migrations';
import type { Migration } from './migrations';

/**
 * Every kv document: its schema, defaults, current version and migrations (keyed by the version a
 * record is migrated FROM, like the project table). Backups carry exactly these keys.
 */
export const KV_DOCS = {
  printers: {
    schema: PrinterStateSchema,
    defaults: defaultPrinterState,
    version: PRINTER_STATE_SCHEMA_VERSION,
    migrations: {} as Readonly<Record<number, Migration>>,
  },
  settings: {
    schema: AppSettingsSchema,
    defaults: defaultAppSettings,
    version: APP_SETTINGS_SCHEMA_VERSION,
    migrations: {} as Readonly<Record<number, Migration>>,
  },
  journal: {
    schema: JournalSchema,
    defaults: defaultJournal,
    version: JOURNAL_SCHEMA_VERSION,
    migrations: {} as Readonly<Record<number, Migration>>,
  },
} as const;

export type KvKey = keyof typeof KV_DOCS;
export const KV_KEYS = Object.keys(KV_DOCS) as KvKey[];
type KvValue<K extends KvKey> = z.output<(typeof KV_DOCS)[K]['schema']>;

export type ParsedKv<K extends KvKey> =
  | { readonly ok: true; readonly value: KvValue<K> }
  | { readonly ok: false; readonly reason: 'newerVersion' | 'corrupt' };

/** Migrates and validates a stored or imported kv value. */
export function parseKvValue<K extends KvKey>(key: K, raw: unknown): ParsedKv<K> {
  const doc = KV_DOCS[key];
  let migrated: unknown;
  try {
    migrated = migrateRecord(raw, doc.version, doc.migrations, { code: 'newerVersion' });
  } catch (error) {
    if (error instanceof DomainError && error.error.code === 'newerVersion') {
      return { ok: false, reason: 'newerVersion' };
    }
    throw error;
  }
  const parsed = doc.schema.safeParse(migrated);
  return parsed.success
    ? { ok: true, value: parsed.data as KvValue<K> }
    : { ok: false, reason: 'corrupt' };
}

// Local reads only. Unrelated damage and future schema versions must not disable a usable lock.
// Recover fields independently so a malformed optional field cannot hide a valid PIN.
function localDefaults(key: KvKey, raw: unknown, defaults: object) {
  if (key !== 'settings' || typeof raw !== 'object' || raw === null) return defaults;
  const fields = AppSettingsSchema.shape;
  const value = raw as Record<string, unknown>;
  if (value.privacyLockEnabled !== true) return defaults;
  return {
    ...defaults,
    privacyLockEnabled: true,
    privacyIdleLockMinutes: fields.privacyIdleLockMinutes
      .catch(5)
      .parse(value.privacyIdleLockMinutes),
    lockCredentialId: fields.lockCredentialId.safeParse(value.lockCredentialId).data,
    lockPinHash: fields.lockPinHash.safeParse(value.lockPinHash).data,
    lockPinSalt: fields.lockPinSalt.safeParse(value.lockPinSalt).data,
  };
}

/**
 * One schema-validated document in the `kv` table. A stored value that fails to parse is copied to
 * `<key>.corrupt` before the default is used, so a bad write can never destroy the only copy.
 * A value written by a newer app is kept as it is: reads see the defaults, writes are refused.
 */
export function createKvDoc<K extends KvKey>(db: TibaeatiDb, key: K) {
  const defaults = KV_DOCS[key].defaults as () => KvValue<K>;

  async function read(): Promise<{ value: KvValue<K>; newer: boolean }> {
    const row = await db.kv.get(key);
    if (row === undefined) return { value: defaults(), newer: false };
    const parsed = parseKvValue(key, row.value);
    if (parsed.ok) return { value: parsed.value, newer: false };
    const value = localDefaults(key, row.value, defaults()) as KvValue<K>;
    if (parsed.reason === 'newerVersion') return { value, newer: true };
    await db.kv.put({ key: `${key}.corrupt`, value: row.value });
    return { value, newer: false };
  }

  async function current(): Promise<KvValue<K>> {
    return (await read()).value;
  }

  /** Read-modify-write in one transaction so concurrent updates cannot lose each other. */
  async function update(mutator: (state: KvValue<K>) => KvValue<K>): Promise<KvValue<K>> {
    return db.transaction('rw', db.kv, async () => {
      const { value, newer } = await read();
      if (newer) throw new DomainError({ code: 'newerVersion' });
      const next = KV_DOCS[key].schema.parse(mutator(value)) as KvValue<K>;
      await db.kv.put({ key, value: next });
      return next;
    });
  }

  /** True when this device holds the document from a newer app version. */
  async function isNewer(): Promise<boolean> {
    return (await read()).newer;
  }

  return { current, update, isNewer };
}
