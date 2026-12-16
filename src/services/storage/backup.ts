import { Unzip, UnzipInflate, Zip, ZipDeflate, strFromU8, strToU8 } from 'fflate';
import { z } from '@/lib/validation';
import { DomainError } from '@/domain/errors';
import { randomId } from '@/domain/ids';
import type { NewId } from '@/domain/ids';
import type { PrintProject } from '@/domain/models/printProject';
import { isSafeBlobFileName } from './blobFileName';
import { mentionedBlobNames, withEditorLock, withExclusiveStorage } from './blobGc';
import { encryptBackup, isEncryptedBackup, unlockBackup } from './backupCrypto';
import { maxBytesFor, type BlobStore } from './blobStore';
import type { BlobRow, ProjectRow, TibaeatiDb } from './db';
import { KV_DOCS, KV_KEYS, parseKvValue } from './kvDoc';
import type { KvKey } from './kvDoc';
import { parseProjectRecord, projectFileNames } from './projectRepo';

export const BACKUP_FORMAT = 'tibaeati-backup';
const LAST_BACKUP_KEY = 'lastBackupAt';
/**
 * Additive optional fields keep this version. A change an older app cannot read bumps it, and older
 * apps then refuse the file with `newerVersion` ("update the app") instead of "damaged".
 */
export const BACKUP_VERSION = 1;

/** Bounds on what an import may expand to, so a hostile or broken file cannot exhaust memory. */
export const MAX_BACKUP_UNCOMPRESSED_BYTES = 1_536 * 1_024 * 1_024;
export const MAX_BACKUP_ENTRIES = 20_000;
const MAX_JSON_ENTRY_BYTES = 64 * 1_024 * 1_024;
const SLICE_BYTES = 1_024 * 1_024;
/** Restored files are written in transactions of about this many bytes, not held all at once. */
const RESTORE_BATCH_BYTES = 32 * 1_024 * 1_024;

const ManifestSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  version: z.literal(BACKUP_VERSION),
  createdAt: z.iso.datetime(),
  appVersion: z.string(),
  scope: z.enum(['all', 'project']).default('all'),
});

const KvEntrySchema = z.object({
  key: z.enum(KV_KEYS),
  value: z.unknown(),
});

const invalidBackup = (): DomainError => new DomainError({ code: 'invalidBackup' });
const newerBackup = (): DomainError => new DomainError({ code: 'newerVersion' });

export interface BackupDeps {
  readonly db: TibaeatiDb;
  readonly blobs: BlobStore;
  readonly now?: () => Date;
  readonly newId?: NewId;
  readonly appVersion?: string;
}

export interface ImportResult {
  readonly projects: number;
  readonly blobs: number;
  /** Backup projects not taken because an unreadable local record has the same id. */
  readonly keptUnreadable?: number;
  /** Imported projects that reference a file neither the backup nor this device has. */
  readonly missingFiles?: number;
}

/** Projects that reference at least one file `has` does not know. */
const withMissingFiles = (
  projects: readonly PrintProject[],
  has: (name: string) => boolean,
): number => projects.filter((p) => projectFileNames(p).some((name) => !has(name))).length;

interface ParsedArchive {
  readonly scope: 'all' | 'project';
  readonly projects: PrintProject[];
  readonly kv: { key: KvKey; value: unknown }[];
  readonly blobNames: ReadonlySet<string>;
}

/** Opens the plain ZIP bytes; can be called more than once (validate pass, then write pass). */
type ArchiveSource = () => ReadableStream<Uint8Array>;

async function pushBlob(file: ZipDeflate, blob: Blob): Promise<void> {
  if (blob.size === 0) {
    file.push(new Uint8Array(0), true);
    return;
  }
  for (let start = 0; start < blob.size; start += SLICE_BYTES) {
    const end = Math.min(start + SLICE_BYTES, blob.size);
    const bytes = new Uint8Array(await blob.slice(start, end).arrayBuffer());
    file.push(bytes, end === blob.size);
  }
}

function jsonEntry(zip: Zip, name: string, value: unknown): void {
  const file = new ZipDeflate(name, { level: 6 });
  zip.add(file);
  file.push(strToU8(JSON.stringify(value)), true);
}

async function buildArchive(
  deps: BackupDeps,
  scope: 'all' | 'project',
  rows: readonly ProjectRow[],
  kv: readonly { key: string; value: unknown }[],
  blobNames: ReadonlySet<string>,
  /** Files a backed-up record mentions: only these make a vanished file a failure. */
  required: ReadonlySet<string> = new Set(),
): Promise<Blob> {
  const chunks: Uint8Array[] = [];
  let failure: Error | undefined;
  const zip = new Zip((err, chunk) => {
    if (err) failure = err;
    else chunks.push(chunk);
  });
  const now = deps.now ?? (() => new Date());
  jsonEntry(zip, 'manifest.json', {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: now().toISOString(),
    appVersion: deps.appVersion ?? __APP_VERSION__,
    scope,
  });
  jsonEntry(zip, 'projects.json', rows);
  jsonEntry(zip, 'kv.json', kv);

  for (const name of blobNames) {
    const row = await deps.db.blobs.get(name);
    if (!row) {
      // A file nothing uses can vanish mid-export (an editor drops an unsaved import); only a
      // file a record needs makes the backup incomplete.
      if (required.has(name)) throw new DomainError({ code: 'readFailed', fileName: name });
      continue;
    }
    // Images and PDFs are already compressed: level 0 stores them without wasting CPU.
    const file = new ZipDeflate(`blobs/${name}`, { level: 0 });
    zip.add(file);
    await pushBlob(file, new Blob([row.bytes], { type: row.mimeType }));
  }
  zip.end();
  if (failure) throw failure;
  return new Blob(chunks as BlobPart[], { type: 'application/zip' });
}

async function readableRows(db: TibaeatiDb, ids?: readonly string[]): Promise<ProjectRow[]> {
  const rows = ids
    ? (await db.projects.bulkGet([...ids])).filter((r) => r !== undefined)
    : await db.projects.toArray();
  // Unreadable records stay in the database (quarantine) but cannot round-trip through a backup.
  return rows.filter((row) => parseProjectRecord(row).ok);
}

/**
 * Streams the archive and validates its entries. Each stored file is handed to `onFile` as soon as
 * it is complete, so at most one file's bytes are held; the JSON entries are checked at the end.
 */
async function scanArchive(
  source: ArchiveSource,
  onFile: (name: string, blob: Blob) => Promise<void>,
): Promise<ParsedArchive> {
  const jsonChunks = new Map<string, Uint8Array[]>();
  const blobNames = new Set<string>();
  const complete: { name: string; blob: Blob }[] = [];
  let handed = 0;
  const seen = new Set<string>();
  let total = 0;
  let failure: DomainError | undefined;

  const fail = (): void => {
    failure ??= invalidBackup();
  };

  const unzip = new Unzip((entry) => {
    if (failure) return;
    const name = entry.name;
    if (name.endsWith('/')) return; // directory marker
    const isBlob = name.startsWith('blobs/');
    const blobName = isBlob ? name.slice('blobs/'.length) : '';
    const knownJson = name === 'manifest.json' || name === 'projects.json' || name === 'kv.json';
    // Allow-list of exact names: rejects '..', absolute paths, separators, backslashes, extra dirs.
    if (
      seen.has(name) ||
      seen.size >= MAX_BACKUP_ENTRIES ||
      !(knownJson || (isBlob && isSafeBlobFileName(blobName)))
    ) {
      fail();
      return;
    }
    seen.add(name);
    const chunks: Uint8Array[] = [];
    if (isBlob) blobNames.add(blobName);
    else jsonChunks.set(name, chunks);
    let entryBytes = 0;
    entry.ondata = (err, chunk, final) => {
      if (err || failure) {
        fail();
        entry.terminate();
        return;
      }
      entryBytes += chunk.length;
      total += chunk.length;
      // Per-file caps are checked while streaming, so one huge entry is refused before it is held.
      const entryCap = isBlob ? maxBytesFor(blobName) : MAX_JSON_ENTRY_BYTES;
      if (total > MAX_BACKUP_UNCOMPRESSED_BYTES || entryBytes > entryCap) {
        fail();
        entry.terminate();
        return;
      }
      chunks.push(chunk);
      if (isBlob && final) complete.push({ name: blobName, blob: new Blob(chunks as BlobPart[]) });
    };
    entry.start();
  });
  unzip.register(UnzipInflate);

  const reader = source().getReader();
  for (;;) {
    let done: boolean;
    try {
      const next = await reader.read();
      done = next.done;
      unzip.push(next.value ?? new Uint8Array(0), done);
    } catch (error) {
      throw error instanceof DomainError ? error : invalidBackup();
    }
    if (failure) {
      await reader.cancel();
      throw failure;
    }
    // Outside the try: a storage error while writing must not read as a damaged file.
    for (let file = complete.shift(); file; file = complete.shift()) {
      await onFile(file.name, file.blob);
      handed += 1;
    }
    if (done) break;
  }
  // An entry that never delivered its bytes was not validated: refuse rather than skip it.
  if (handed !== blobNames.size) throw invalidBackup();

  const jsonOf = (name: string): unknown => {
    const chunks = jsonChunks.get(name);
    if (!chunks) throw invalidBackup();
    const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let offset = 0;
    for (const c of chunks) {
      bytes.set(c, offset);
      offset += c.length;
    }
    try {
      return JSON.parse(strFromU8(bytes));
    } catch {
      throw invalidBackup();
    }
  };

  const rawManifest = jsonOf('manifest.json');
  // A newer format is refused with its own message: the user needs an update, not a new file.
  const declared = z.object({ version: z.number() }).safeParse(rawManifest);
  if (declared.success && declared.data.version > BACKUP_VERSION) throw newerBackup();
  const manifest = ManifestSchema.safeParse(rawManifest);
  const rows = z.array(z.unknown()).safeParse(jsonOf('projects.json'));
  const kv = z.array(KvEntrySchema).safeParse(jsonOf('kv.json'));
  if (!manifest.success || !rows.success || !kv.success) throw invalidBackup();

  const projects: PrintProject[] = [];
  for (const row of rows.data) {
    const parsed = parseProjectRecord(row);
    if (!parsed.ok) throw parsed.reason === 'newerVersion' ? newerBackup() : invalidBackup();
    projects.push(parsed.project);
  }
  for (const entry of kv.data) {
    const parsed = parseKvValue(entry.key, entry.value);
    if (!parsed.ok) throw parsed.reason === 'newerVersion' ? newerBackup() : invalidBackup();
  }

  return { scope: manifest.data.scope, projects, kv: kv.data, blobNames };
}

/**
 * The app lock belongs to the device: a WebAuthn credential only works where it was made, so a
 * backup never carries it and a restore keeps this device's own lock (or none).
 */
const LOCK_KEYS = ['privacyLockEnabled', 'lockCredentialId', 'lockPinHash', 'lockPinSalt'];

function withLockFrom(value: unknown, device: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  const next: Record<string, unknown> = Object.fromEntries(
    Object.entries(value).filter(([key]) => !LOCK_KEYS.includes(key)),
  );
  const local = (typeof device === 'object' && device !== null ? device : {}) as Record<
    string,
    unknown
  >;
  for (const key of LOCK_KEYS) if (local[key] !== undefined) next[key] = local[key];
  next.privacyLockEnabled = local.privacyLockEnabled === true;
  return next;
}

export function createBackup(deps: BackupDeps) {
  const { db, blobs } = deps;
  const newId = deps.newId ?? randomId;

  async function sourceOf(file: Blob, passphrase: string | undefined): Promise<ArchiveSource> {
    if (!(await isEncryptedBackup(file))) return () => file.stream();
    if (!passphrase) throw new DomainError({ code: 'passphraseRequired' });
    return unlockBackup(file, passphrase);
  }

  /**
   * Restore streaming (plan §5.19): a first pass validates every entry and file without writing,
   * so one bad file changes nothing; a second pass writes the files in bounded batches. Files
   * written before a later failure (full disk) are unreferenced and the blob GC sweeps them.
   */
  async function readAndStoreFiles(
    source: ArchiveSource,
    fits: (archive: ParsedArchive) => boolean,
    /**
     * QA-S2: keep a file already stored under the same name. Names are random and stored files
     * never change, so a local file with that name is already the right one; overwriting it let
     * an edited archive swap the images of the user's other projects. Only `replace` overwrites.
     */
    replacements?: Map<string, string>,
  ): Promise<ParsedArchive> {
    const archive = await scanArchive(source, async (name, blob) => {
      await blobs.restoreRow(name, blob);
    });
    if (!fits(archive)) throw invalidBackup();
    let batch: BlobRow[] = [];
    let batchBytes = 0;
    const flush = async (): Promise<void> => {
      if (batch.length > 0) {
        const stored = new Set(
          (
            await db.blobs
              .where(':id')
              .anyOf(batch.map((row) => row.fileName))
              .primaryKeys()
          ).map(String),
        );
        // Existing files remain untouched until the project transaction commits. Stage only
        // changed bytes under internal keys that can never be referenced by a project.
        const fresh: BlobRow[] = [];
        for (const row of batch) {
          if (!stored.has(row.fileName)) {
            fresh.push(row);
            continue;
          }
          if (!replacements) continue;
          const prior = await db.blobs.get(row.fileName);
          if (prior?.byteLength === row.byteLength) {
            const bytes = new Uint8Array(prior.bytes);
            if (new Uint8Array(row.bytes).every((b, i) => b === bytes[i])) continue;
          }
          const staged = ':restore:' + newId();
          replacements.set(row.fileName, staged);
          fresh.push({ ...row, fileName: staged });
        }
        batch = fresh;
      }
      if (batch.length > 0) await db.blobs.bulkPut(batch);
      batch = [];
      batchBytes = 0;
    };
    // Rows are read before each bulkPut opens its own transaction (see BlobStore.restoreRow).
    const written = await scanArchive(source, async (name, blob) => {
      if (!archive.blobNames.has(name)) throw invalidBackup();
      batch.push(await blobs.restoreRow(name, blob));
      batchBytes += blob.size;
      if (batchBytes >= RESTORE_BATCH_BYTES) await flush();
    });
    await flush();
    if (written.blobNames.size !== archive.blobNames.size) throw invalidBackup();
    return archive;
  }

  return {
    /** Everything: readable projects, printers/settings/journal and every stored file. */
    async exportAll(
      options: {
        passphrase?: string;
        /** Called with the number of exported projects whose files are missing, when any are. */
        onMissing?: (projects: number) => void;
      } = {},
    ): Promise<Blob> {
      return withEditorLock(async () => {
        const { kv, rows, stored } = await db.transaction(
          'r',
          db.kv,
          db.projects,
          db.blobs,
          async () => {
            const kv = (await db.kv.toArray())
              .filter((row) => row.key in KV_DOCS)
              .map((row) =>
                row.key === 'settings'
                  ? { ...row, value: withLockFrom(row.value, undefined) }
                  : row,
              );
            const rows = await readableRows(db);
            const stored = new Set(
              (await db.blobs.toCollection().primaryKeys()).filter(isSafeBlobFileName),
            );
            return { kv, rows, stored };
          },
        );
        if (options.onMissing) {
          const projects = rows.flatMap((row) => {
            const parsed = parseProjectRecord(row);
            return parsed.ok ? [parsed.project] : [];
          });
          const missing = withMissingFiles(projects, (name) => stored.has(name));
          if (missing > 0) options.onMissing(missing);
        }
        const required = mentionedBlobNames([rows, kv]);
        const zip = await buildArchive(deps, 'all', rows, kv, stored, required);
        return options.passphrase === undefined
          ? zip
          : await encryptBackup(zip, options.passphrase);
      });
    },

    /**
     * Records that a full backup left the device. Call only once the file was actually saved or
     * shared: a cancelled share sheet is not a backup. Device-local (not in KV_DOCS): a restored
     * backup must not claim this device was backed up.
     */
    async markBackedUp(): Promise<void> {
      await db.kv.put({
        key: LAST_BACKUP_KEY,
        value: (deps.now ?? (() => new Date()))().toISOString(),
      });
    },

    isEncrypted: isEncryptedBackup,

    /** When this device last made a full backup, ISO; undefined when never. */
    async lastBackupAt(): Promise<string | undefined> {
      const value = (await db.kv.get(LAST_BACKUP_KEY))?.value;
      return typeof value === 'string' ? value : undefined;
    },

    /**
     * Restores a full backup. `replace` first empties projects, history, files and the known kv
     * documents; `merge` keeps local data and takes an imported project only when it is newer.
     * The whole archive is validated before the first write.
     */
    // QA review: the editor lock keeps a file sweep from running between the file writes and the
    // records that use them.
    async importAll(
      file: Blob,
      options: { mode: 'merge' | 'replace'; passphrase?: string },
    ): Promise<ImportResult> {
      return withExclusiveStorage(async () => {
        const source = await sourceOf(file, options.passphrase);
        const replacements = new Map<string, string>();
        try {
          const archive = await readAndStoreFiles(
            source,
            (a) => a.scope === 'all',
            options.mode === 'replace' ? replacements : undefined,
          );
          let imported = 0;
          const taken: PrintProject[] = [];
          let kept = 0;
          let missing = 0;
          await db.transaction('rw', db.projects, db.projectVersions, db.blobs, db.kv, async () => {
            const deviceSettings = (await db.kv.get('settings'))?.value;
            // A record this app cannot read (corrupt, or from a newer version) is never deleted or
            // overwritten by a restore: it is not in any backup, so this would be its only copy.
            const unreadable = (await db.projects.toArray()).filter(
              (row) => !parseProjectRecord(row).ok,
            );
            const unreadableIds = new Set(unreadable.map((row) => row.id));
            if (options.mode === 'replace') {
              const keptVersions = (await db.projectVersions.toArray()).filter((v) =>
                unreadableIds.has(v.projectId),
              );
              const keptFiles = new Set(
                [...unreadable, ...keptVersions].flatMap((row) => [...mentionedBlobNames(row)]),
              );
              for (const [name, temp] of replacements) {
                if (keptFiles.has(name)) continue;
                const staged = await db.blobs.get(temp);
                if (!staged) throw invalidBackup();
                await db.blobs.put({ ...staged, fileName: name });
              }
              // A partial archive must not discard the only remaining local image it references.
              for (const name of archive.projects.flatMap(projectFileNames)) keptFiles.add(name);
              const stale = (await db.blobs.toCollection().primaryKeys()).filter(
                (name) => !archive.blobNames.has(name) && !keptFiles.has(name),
              );
              const readableIds = (await db.projects.toCollection().primaryKeys()).filter(
                (id) => !unreadableIds.has(id),
              );
              await Promise.all([
                db.projects.bulkDelete(readableIds),
                db.projectVersions
                  .filter((v) => !unreadableIds.has(v.projectId))
                  .delete()
                  .then(() => undefined),
                db.blobs.bulkDelete(stale),
                db.kv.bulkDelete(
                  KV_KEYS.filter(
                    (k) => k !== 'settings' || archive.kv.some((entry) => entry.key === 'settings'),
                  ).flatMap((k) => [k, `${k}.corrupt`]),
                ),
              ]);
            }
            for (const project of archive.projects) {
              if (unreadableIds.has(project.id)) {
                kept += 1;
                continue;
              }
              const existing = await db.projects.get(project.id);
              const existingParsed = existing ? parseProjectRecord(existing) : undefined;
              const keepLocal =
                options.mode === 'merge' &&
                existingParsed?.ok === true &&
                existingParsed.project.updatedAt >= project.updatedAt;
              if (keepLocal) continue;
              await db.projects.put(project);
              imported += 1;
              taken.push(project);
            }
            // A file the backup lacks may already be on this device (merge); it is never refused.
            const outside = [
              ...new Set(taken.flatMap(projectFileNames).filter((n) => !archive.blobNames.has(n))),
            ];
            const local = new Set(await db.blobs.where('fileName').anyOf(outside).primaryKeys());
            missing = withMissingFiles(taken, (n) => archive.blobNames.has(n) || local.has(n));
            for (const entry of archive.kv) {
              if (options.mode === 'merge' && (await db.kv.get(entry.key))) continue;
              await db.kv.put({
                key: entry.key,
                value:
                  entry.key === 'settings'
                    ? withLockFrom(entry.value, deviceSettings)
                    : entry.value,
              });
            }
          });
          return {
            projects: imported,
            blobs: archive.blobNames.size,
            ...(kept > 0 ? { keptUnreadable: kept } : {}),
            ...(missing > 0 ? { missingFiles: missing } : {}),
          };
        } catch (error) {
          if (replacements.size)
            await db.blobs.bulkDelete([...replacements.values()]).catch(() => undefined);
          throw error;
        }
      });
    },

    /** One project with its files, as a file that can move to another device. */
    async exportProject(id: string): Promise<Blob> {
      return withEditorLock(async () => {
        const rows = await readableRows(db, [id]);
        const row = rows[0];
        if (!row) throw new DomainError({ code: 'readFailed', fileName: id });
        const parsed = parseProjectRecord(row);
        if (!parsed.ok) throw new DomainError({ code: 'corruptProject', fileName: id });
        const names = new Set(projectFileNames(parsed.project));
        return buildArchive(deps, 'project', rows, [], names);
      });
    },

    /** Adds the project to the library. An id that already exists locally gets a fresh id (a copy). */
    async importProject(file: Blob): Promise<string> {
      return withEditorLock(async () => {
        const source = await sourceOf(file, undefined);
        const archive = await readAndStoreFiles(
          source,
          (a) => a.scope === 'project' && a.projects.length === 1,
        );
        const project = archive.projects[0];
        if (!project) throw invalidBackup();
        let finalId = project.id;
        await db.transaction('rw', db.projects, async () => {
          if (await db.projects.get(project.id)) finalId = newId();
          await db.projects.put({ ...project, id: finalId });
        });
        return finalId;
      });
    },
  };
}

export type Backup = ReturnType<typeof createBackup>;
