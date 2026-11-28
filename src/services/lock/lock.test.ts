import { hashPin, verifyPin } from './index';

describe('PIN lock (D14)', () => {
  it('verifies the right PIN only, with a fresh salt per hash', async () => {
    const a = await hashPin('123456');
    const b = await hashPin('123456');
    expect(a.salt).not.toBe(b.salt);
    expect(await verifyPin('123456', a.hash, a.salt)).toBe(true);
    expect(await verifyPin('123457', a.hash, a.salt)).toBe(false);
    expect(await verifyPin('12345', a.hash, a.salt)).toBe(false);
    await expect(hashPin('12ab56')).rejects.toThrow();
  });
});
