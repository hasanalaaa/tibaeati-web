import type { TibaeatiDb } from './db';
import { createKvDoc } from './kvDoc';

export const createSettingsStore = (db: TibaeatiDb) => createKvDoc(db, 'settings');

export type SettingsStore = ReturnType<typeof createSettingsStore>;
