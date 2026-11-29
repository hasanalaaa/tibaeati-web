import { describe, expect, it } from 'vitest';
import { DomainError, appErrorOf } from './errors';

describe('appErrorOf', () => {
  it('reads a DomainError, a quota error and a Dexie-wrapped quota error', () => {
    expect(appErrorOf(new DomainError({ code: 'fileTooLarge' }))).toEqual({ code: 'fileTooLarge' });
    const quota = new DOMException('full', 'QuotaExceededError');
    expect(appErrorOf(quota)).toEqual({ code: 'storageFull' });
    expect(appErrorOf({ name: 'AbortError', inner: quota })).toEqual({ code: 'storageFull' });
  });

  it('leaves anything else unexplained', () => {
    expect(appErrorOf(new Error('boom'))).toBeUndefined();
    expect(appErrorOf('x')).toBeUndefined();
  });
});
