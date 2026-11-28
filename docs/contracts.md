# Persisted contracts (frozen at 1.0.0)

From 1.0.0 every change to these shapes needs a migration and a test (D17 is closed). Users' data lives in
their browser; there is no server copy to fix it from.

| Contract | Where | Version |
|---|---|---|
| IndexedDB database `tibaeati` | `src/services/storage/db.ts` | Dexie schema 1: `projects`, `projectVersions`, `blobs`, `kv` |
| Project record | `src/domain/models/printProject.ts` | `schemaVersion` 1 |
| Printer state (`kv: printers`) | `src/domain/models/printerState.ts` | `schemaVersion` 1 |
| App settings (`kv: settings`) | `src/domain/models/appSettings.ts` | `schemaVersion` 1 (lock fields optional) |
| Journal (`kv: journal`) | `src/domain/models/journal.ts` | `schemaVersion` 1 |
| Backup archive (`.tibaeati` zip) | `src/services/storage/backup.ts` | `format: tibaeati-backup`, `version` 1 |
| Batch plan key on cards | `src/domain/batch/overlayPlan.ts` | `t:` / `q:` parts joined by U+0001 |
| Service worker messages | `src/sw.ts` ↔ `src/app/pwa.ts` | `PRECACHE_PROGRESS {done,total}`, `PRECACHE_DONE`, `SKIP_WAITING` |

Rules:
1. Add a field: make it optional or give it a zod default; no version bump needed.
2. Rename, remove or change the meaning of a field: bump that `schemaVersion`, add a migration in
   `src/services/storage/migrations.ts`, and a test that loads a v(n−1) record.
3. Dexie table/index change: new `this.version(n)` block in `db.ts` with an upgrade function.
4. Backups: readers must keep accepting every older `version`.
5. The app lock (`privacyLockEnabled`, `lockCredentialId`, `lockPinHash`, `lockPinSalt`) is device-bound:
   never exported, and a restore keeps the device's own values.
