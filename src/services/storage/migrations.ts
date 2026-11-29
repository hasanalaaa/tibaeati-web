import { DomainError } from '@/domain/errors';
import type { AppError } from '@/domain/errors';
import { PRINT_PROJECT_SCHEMA_VERSION } from '@/domain/models/printProject';

export type Migration = (record: Record<string, unknown>) => Record<string, unknown>;

/**
 * Keyed by the version a record is migrated FROM; each step returns a record at version + 1.
 * Version 1 is current, so the table is empty. Add `1: (r) => ({ ...r, schemaVersion: 2 })` here
 * together with the zod schema change.
 */
const PROJECT_MIGRATIONS: Readonly<Record<number, Migration>> = {};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Steps a raw record up to `current`. Throws `newer` when the record comes from a newer app, so
 * callers keep it untouched instead of treating it as damaged.
 */
export function migrateRecord(
  raw: unknown,
  current: number,
  steps: Readonly<Record<number, Migration>>,
  newer: AppError,
): unknown {
  if (!isRecord(raw)) return raw; // the zod parse reports the real problem
  let version = typeof raw.schemaVersion === 'number' ? raw.schemaVersion : 1;
  if (version > current) throw new DomainError(newer);
  let record = raw;
  while (version < current) {
    const step = steps[version];
    if (!step) return raw;
    record = step(record);
    version += 1;
  }
  return record;
}

/** Brings a raw stored project up to the current shape. Throws `unsupportedProjectVersion` when newer. */
export const migrateProjectRecord = (raw: unknown): unknown =>
  migrateRecord(raw, PRINT_PROJECT_SCHEMA_VERSION, PROJECT_MIGRATIONS, {
    code: 'unsupportedProjectVersion',
  });
