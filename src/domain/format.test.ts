import { formatTrimmed } from './format';

describe('formatTrimmed', () => {
  it('drops trailing zeros and negative zero', () => {
    expect(formatTrimmed(0.4, 2)).toBe('0.4');
    expect(formatTrimmed(1, 2)).toBe('1');
    expect(formatTrimmed(-0.001, 2)).toBe('0');
    expect(formatTrimmed(-0.45, 2)).toBe('-0.45');
    expect(formatTrimmed(2.1, 1)).toBe('2.1');
  });
});
