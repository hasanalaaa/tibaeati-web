import { formatBytes } from './bytes';

describe('formatBytes', () => {
  it('scales units', () => {
    expect(formatBytes(512, 'en')).toBe('512 byte');
    expect(formatBytes(1_536, 'en')).toMatch(/1\.5\s?kB/);
    expect(formatBytes(5 * 1_024 * 1_024, 'en')).toMatch(/5\s?MB/);
  });
});

describe('UX-2 Latin digits', () => {
  it('formats sizes with Latin digits in Arabic', () => {
    expect(formatBytes(1_536, 'ar')).toMatch(/1[.,٫]5/);
    expect(formatBytes(1_536, 'ar')).not.toMatch(/[٠-٩]/);
  });
});
