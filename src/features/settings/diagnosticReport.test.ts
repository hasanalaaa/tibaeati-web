import { describe, expect, it } from 'vitest';
import { diagnosticReport } from './diagnosticReport';

describe('diagnosticReport', () => {
  it('lists counts and error codes, one fact per line', () => {
    const text = diagnosticReport({
      appVersion: '1.3.0',
      userAgent: 'UA',
      installed: false,
      persisted: undefined,
      usageBytes: 1024,
      quotaBytes: undefined,
      projects: 3,
      unreadableProjects: 1,
      files: 7,
      fileBytes: 900,
      canvasPixelBudget: 12_000_000,
      devicePixelRatio: 3,
      language: 'ar',
      errors: [{ code: 'save:storageFull', at: '2026-11-29T10:00:00.000Z' }],
      now: new Date('2026-11-29T11:00:00.000Z'),
    });
    expect(text).toContain('Tibaeati 1.3.0 diagnostic report');
    expect(text).toContain('storage persisted: unknown');
    expect(text).toContain('storage used/quota bytes: 1024 / unknown');
    expect(text).toContain('projects: 3 (unreadable: 1)');
    expect(text).toContain('  2026-11-29T10:00:00.000Z save:storageFull');
  });
});
