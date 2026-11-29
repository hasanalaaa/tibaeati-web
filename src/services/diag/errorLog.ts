/**
 * The last few error codes on this device, for the diagnostic report. Callers pass an error code or
 * a fixed tag, never a message: messages can hold file or project names (N7).
 */
const KEY = 'tibaeati.errorLog';
const MAX_ENTRIES = 10;

export interface LoggedError {
  readonly code: string;
  readonly at: string;
}

export function recentErrors(): LoggedError[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(raw)
      ? raw.filter(
          (e): e is LoggedError =>
            typeof e === 'object' &&
            e !== null &&
            typeof (e as LoggedError).code === 'string' &&
            typeof (e as LoggedError).at === 'string',
        )
      : [];
  } catch {
    return []; // storage blocked (private mode, previews): the report just has no history
  }
}

export function recordError(code: string, now: Date = new Date()): void {
  const next = [...recentErrors(), { code: code.slice(0, 64), at: now.toISOString() }];
  try {
    localStorage.setItem(KEY, JSON.stringify(next.slice(-MAX_ENTRIES)));
  } catch {
    // Logging must never become the failure: a blocked or full localStorage drops the entry.
  }
}
