import type { LoggedError } from '@/services/diag';

export interface DiagnosticFacts {
  readonly appVersion: string;
  readonly userAgent: string;
  readonly installed: boolean;
  readonly persisted: boolean | undefined;
  readonly usageBytes: number | undefined;
  readonly quotaBytes: number | undefined;
  readonly projects: number;
  readonly unreadableProjects: number;
  readonly files: number;
  readonly fileBytes: number;
  readonly canvasPixelBudget: number;
  readonly devicePixelRatio: number;
  readonly language: string;
  readonly errors: readonly LoggedError[];
  readonly now: Date;
}

const orUnknown = (value: number | boolean | undefined): string =>
  value === undefined ? 'unknown' : String(value);

/**
 * Plain text the user can paste into a message. Counts and codes only: no project names, file names,
 * pixels or settings values (N7), so it is safe to send to anyone.
 */
export function diagnosticReport(f: DiagnosticFacts): string {
  return [
    `Tibaeati ${f.appVersion} diagnostic report`,
    `generated: ${f.now.toISOString()}`,
    `browser: ${f.userAgent}`,
    `installed: ${String(f.installed)}`,
    `language: ${f.language}`,
    `storage persisted: ${orUnknown(f.persisted)}`,
    `storage used/quota bytes: ${orUnknown(f.usageBytes)} / ${orUnknown(f.quotaBytes)}`,
    `projects: ${String(f.projects)} (unreadable: ${String(f.unreadableProjects)})`,
    `stored files: ${String(f.files)} (${String(f.fileBytes)} bytes)`,
    `canvas pixel budget: ${String(f.canvasPixelBudget)}`,
    `device pixel ratio: ${String(f.devicePixelRatio)}`,
    `recent errors (${String(f.errors.length)}):`,
    ...f.errors.map((e) => `  ${e.at} ${e.code}`),
  ].join('\n');
}
