import type { CalibrationRecord } from './models/journal';

/** HomeDashboardViewModel.isCalibrationStale window: strictly older than 30 days. */
export const CALIBRATION_STALE_MS = 30 * 24 * 60 * 60 * 1000;

/** `profile`: no calibration on this device, but the printer's built-in profile was measured. */
export type CalibrationStatus = 'none' | 'profile' | 'stale' | 'fresh';

export function calibrationStatus(
  record: CalibrationRecord | undefined,
  now: Date,
  measuredProfile = false,
): CalibrationStatus {
  if (!record) return measuredProfile ? 'profile' : 'none';
  return now.getTime() - new Date(record.date).getTime() > CALIBRATION_STALE_MS ? 'stale' : 'fresh';
}

export interface ResumeCandidate {
  readonly id: string;
  readonly name: string;
  readonly updatedAt: string;
}

/**
 * HomeDashboardViewModel.refresh resume rule. The web has no separate autosave slot (every edit
 * saves into the library), so it reduces to "the newest saved project" (spec §7 Q3).
 */
export function resumeTarget(projects: readonly ResumeCandidate[]): ResumeCandidate | undefined {
  let newest: ResumeCandidate | undefined;
  for (const p of projects) {
    if (!newest || Date.parse(p.updatedAt) > Date.parse(newest.updatedAt)) newest = p;
  }
  return newest;
}

/** `"{nickname} · {title}"`, or the title when the trimmed nickname is empty. */
export function printerDisplayName(nickname: string | undefined, title: string): string {
  const trimmed = nickname?.trim() ?? '';
  return trimmed === '' ? title : `${trimmed} · ${title}`;
}
