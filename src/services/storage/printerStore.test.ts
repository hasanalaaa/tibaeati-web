// @vitest-environment node
import 'fake-indexeddb/auto';
import { TibaeatiDb } from './db';
import { createStorage } from './index';

let counter = 0;
let ids = 0;
const setup = () =>
  createStorage(new TibaeatiDb(`printers-${++counter}`), {
    now: () => new Date(Date.UTC(2026, 0, 1)),
    newId: () => `p${++ids}`,
  });

describe('printer store (saved printers)', () => {
  it('add, activate, calibrate, reload, clear: state survives a fresh store on the same db', async () => {
    const s = setup();
    const a = await s.printers.add('brotherDCPT720DW', 'Office');
    const b = await s.printers.add('canonPixmaG3411', 'Home');
    expect((await s.printers.current()).activePrinterId).toBe(a);

    await s.printers.activate(b);
    await s.printers.setCalibration(b, { xMM: 0.5, yMM: -0.25, scaleX: 1.001, scaleY: 0.999 });
    const reopened = createStorage(s.db);
    expect(await reopened.printers.activeSelection()).toEqual({
      profileId: 'canonPixmaG3411',
      nickname: 'Home',
      measured: { x: 0.5, y: -0.25, scaleX: 1.001, scaleY: 0.999 },
    });

    await reopened.printers.setCalibration(b, undefined);
    expect((await reopened.printers.activeSelection()).measured).toBeUndefined();
    expect((await reopened.printers.current()).savedPrinters[0]?.createdAt).toBe(
      '2026-01-01T00:00:00.000Z',
    );
  });

  it('delete the active printer falls back; concurrent updates do not lose writes', async () => {
    const s = setup();
    const [a, b] = await Promise.all([
      s.printers.add('hpLaserJet', 'A'),
      s.printers.add('epsonEcoTank', 'B'),
    ]);
    expect((await s.printers.current()).savedPrinters).toHaveLength(2);
    await s.printers.remove((await s.printers.current()).activePrinterId ?? a);
    expect((await s.printers.current()).savedPrinters).toHaveLength(1);
    await s.printers.remove(
      (await s.printers.current()).savedPrinters[0]?.id ?? b,
    );
    expect(await s.printers.activeSelection()).toEqual({ profileId: 'brotherDCPT720DW' });
  });

  it('records the calibration in the journal alongside', async () => {
    const s = setup();
    await s.journal.recordCalibration('hpLaserJet');
    expect((await s.journal.lastCalibration())?.profileId).toBe('hpLaserJet');
  });
});
