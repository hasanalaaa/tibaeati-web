import {
  activateSavedPrinter,
  activePrinterSelection,
  addSavedPrinter,
  deleteSavedPrinter,
  renameSavedPrinter,
  setPrinterCalibration,
  recordPrinterVerification,
  setPrinterMargins,
  setPrinterTone,
  setPrinterManualDuplex,
  type ActivePrinterSelection,
  type CalibrationOverride,
  type PrintableMargins,
  type VerificationRecord,
} from '@/domain/models/printerState';
import { randomId, type NewId } from '@/domain/ids';
import type { PaperSizeOption } from '@/domain/models/projectSettings';
import type { PrinterProfileId } from '@/domain/printers/profiles';
import type { ToneAdjustment } from '@/domain/printers/tone';
import type { TibaeatiDb } from './db';
import { createKvDoc } from './kvDoc';

/**
 * Mirror of Swift PrinterStoreMigrator's `current()` / `update(_:)`, plus the saved-printer
 * transitions of SPEC X3. Other features read the active printer with `activeSelection()`.
 */
export function createPrinterStore(
  db: TibaeatiDb,
  deps: { readonly now?: () => Date; readonly newId?: NewId } = {},
) {
  const doc = createKvDoc(db, 'printers');
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? randomId;
  return {
    ...doc,
    /** Profile, nickname and measured calibration of the active printer (default profile if none). */
    async activeSelection(): Promise<ActivePrinterSelection> {
      return activePrinterSelection(await doc.current());
    },
    /** Saves a printer and returns its id. The first saved printer becomes active. */
    async add(profileId: PrinterProfileId, nickname: string): Promise<string> {
      const id = newId();
      await doc.update((s) =>
        addSavedPrinter(s, { id, profileId, nickname, createdAt: now().toISOString() }),
      );
      return id;
    },
    activate: (id: string) => doc.update((s) => activateSavedPrinter(s, id)),
    rename: (id: string, nickname: string) =>
      doc.update((s) => renameSavedPrinter(s, id, nickname)),
    remove: (id: string) => doc.update((s) => deleteSavedPrinter(s, id)),
    setCalibration: (id: string, calibration: CalibrationOverride | undefined) =>
      doc.update((s) => setPrinterCalibration(s, id, calibration)),
    setManualDuplex: (id: string, manualDuplex: boolean) =>
      doc.update((s) => setPrinterManualDuplex(s, id, manualDuplex)),
    setMargins: (id: string, margins: PrintableMargins | undefined) =>
      doc.update((s) => setPrinterMargins(s, id, margins)),
    setTone: (id: string, paper: PaperSizeOption, tone: ToneAdjustment | undefined) =>
      doc.update((s) => setPrinterTone(s, id, paper, tone)),
    recordVerification: (id: string, record: VerificationRecord) =>
      doc.update((s) => recordPrinterVerification(s, id, record)),
  };
}

export type PrinterStore = ReturnType<typeof createPrinterStore>;
