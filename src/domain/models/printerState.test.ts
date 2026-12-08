import { applyPrinterProfile } from '../printers/profiles';
import { defaultProjectSettings } from './projectSettings';
import {
  activateSavedPrinter,
  activeManualDuplex,
  activePrinter,
  activePrinterSelection,
  addSavedPrinter,
  defaultPrinterState,
  deleteSavedPrinter,
  PrinterStateSchema,
  printerManualDuplex,
  printerColor,
  printerTone,
  renameSavedPrinter,
  setPrinterCalibration,
  recordPrinterVerification,
  setPrinterManualDuplex,
  setPrinterMargins,
  setPrinterTone,
  VERIFICATION_HISTORY_LIMIT,
  type PrinterState,
} from './printerState';
import { BROTHER_DCP_T720DW_LUT } from '../printers/luts/brotherDCPT720DW';

const at = '2026-01-01T00:00:00.000Z';
const cal = { xMM: 0.4, yMM: -0.2, scaleX: 1.002, scaleY: 0.998 };

function twoPrinters(): PrinterState {
  let s = addSavedPrinter(defaultPrinterState(), {
    id: 'a',
    profileId: 'brotherDCPT720DW',
    nickname: ' Office ',
    createdAt: at,
  });
  s = addSavedPrinter(s, {
    id: 'b',
    profileId: 'canonPixmaG3411',
    nickname: 'Home',
    createdAt: at,
  });
  return s;
}

describe('saved printers', () => {
  it('keeps a tone per printer and paper, and drops the field when the last is cleared (COLOR)', () => {
    const warm = { gamma: 0.91, contrast: -0.1, warmth: 0.06 };
    let s = setPrinterTone(twoPrinters(), 'a', 'a4', warm);
    s = setPrinterTone(s, 'a', 'letter', { ...warm, warmth: 0 });
    const a = () => s.savedPrinters.find((p) => p.id === 'a');
    expect(a()?.toneByPaper?.a4).toEqual(warm);
    expect(s.savedPrinters.find((p) => p.id === 'b')?.toneByPaper).toBeUndefined();
    expect(() => setPrinterTone(s, 'a', 'a4', { ...warm, gamma: 9 })).toThrow();
    s = setPrinterTone(s, 'a', 'a4', undefined);
    expect(Object.keys(a()?.toneByPaper ?? {})).toEqual(['letter']);
    s = setPrinterTone(s, 'a', 'letter', undefined);
    expect(Object.hasOwn(a() ?? {}, 'toneByPaper')).toBe(false);
  });

  it("applies the model's measured colour profile, with the user's strip pick on top (COLOR)", () => {
    let s = twoPrinters();
    const find = (id: string) => {
      const p = s.savedPrinters.find((x) => x.id === id);
      if (!p) throw new Error(id);
      return p;
    };
    // DCP-T720DW has a measured table and no strip pick yet; the Canon has neither.
    expect(printerTone(find('a'), 'a4')).toBeUndefined();
    expect(printerColor(find('a'), 'a4')).toEqual({ lut: BROTHER_DCP_T720DW_LUT });
    expect(printerColor(find('b'), 'a4')).toBeUndefined();
    const warm = { gamma: 1, contrast: 0, warmth: 0.04 };
    s = setPrinterTone(s, 'a', 'a4', warm);
    expect(printerColor(find('a'), 'a4')).toEqual({ tone: warm, lut: BROTHER_DCP_T720DW_LUT });
    expect(printerColor(find('a'), 'letter')).toEqual({ lut: BROTHER_DCP_T720DW_LUT });
  });

  it('keeps measured margins and verification history per printer (PRN-AREA, VER-2)', () => {
    let s = twoPrinters();
    const margins = { topMM: 3, rightMM: 4, bottomMM: 5.5, leftMM: 4 };
    s = setPrinterMargins(s, 'b', margins);
    expect(s.savedPrinters.find((p) => p.id === 'b')?.printableMarginsMM).toEqual(margins);
    expect(() => setPrinterMargins(s, 'b', { ...margins, topMM: 16 })).toThrow();
    for (let i = 0; i < VERIFICATION_HISTORY_LIMIT + 2; i += 1) {
      s = recordPrinterVerification(s, 'b', {
        at: new Date(i * 1000).toISOString(),
        engine: 'ver-2',
        sheets: 2,
        driftMM: i,
        spreadMM: 0.1,
      });
    }
    const history = s.savedPrinters.find((p) => p.id === 'b')?.verificationHistory ?? [];
    expect(history).toHaveLength(VERIFICATION_HISTORY_LIMIT);
    expect(history.at(-1)?.driftMM).toBe(VERIFICATION_HISTORY_LIMIT + 1);
    expect(PrinterStateSchema.parse(s)).toEqual(s);
    s = setPrinterMargins(s, 'b', undefined);
    expect(s.savedPrinters.find((p) => p.id === 'b')).not.toHaveProperty('printableMarginsMM');
  });

  it('manual duplex follows the profile until the user says otherwise (PRN-2)', () => {
    let s = twoPrinters();
    expect(activeManualDuplex(defaultPrinterState())).toBe(false);
    expect(activeManualDuplex(s)).toBe(false);
    const canon = () => {
      const p = s.savedPrinters.find((x) => x.id === 'b');
      if (!p) throw new Error('missing printer b');
      return printerManualDuplex(p);
    };
    expect(canon()).toBe(true);
    s = setPrinterManualDuplex(s, 'b', false);
    expect(canon()).toBe(false);
    s = setPrinterManualDuplex(s, 'a', true);
    expect(activeManualDuplex(s)).toBe(true);
    expect(PrinterStateSchema.parse(s)).toEqual(s);
    expect(() => setPrinterManualDuplex(s, 'missing', true)).toThrow();
  });

  it('first printer becomes active and mirrors the Swift fields; nickname is trimmed', () => {
    const s = twoPrinters();
    expect(s.activePrinterId).toBe('a');
    expect(s.selectedProfileId).toBe('brotherDCPT720DW');
    expect(s.nickname).toBe('Office');
    expect(s.savedPrinters.map((p) => p.id)).toEqual(['a', 'b']);
    expect(PrinterStateSchema.parse(s)).toEqual(s);
  });

  it('activate switches the mirror and moves the calibration override with the printer', () => {
    let s = setPrinterCalibration(twoPrinters(), 'a', cal);
    expect(s.calibrationOverrides.brotherDCPT720DW).toEqual(cal);
    s = activateSavedPrinter(s, 'b');
    expect(s.selectedProfileId).toBe('canonPixmaG3411');
    expect(s.nickname).toBe('Home');
    expect(s.calibrationOverrides).toEqual({});
    expect(activePrinterSelection(s).measured).toBeUndefined();
    s = activateSavedPrinter(s, 'a');
    expect(activePrinterSelection(s).measured).toEqual({
      x: 0.4,
      y: -0.2,
      scaleX: 1.002,
      scaleY: 0.998,
    });
  });

  it('two printers of one profile keep separate calibrations', () => {
    let s = addSavedPrinter(twoPrinters(), {
      id: 'c',
      profileId: 'brotherDCPT720DW',
      nickname: 'Second',
      createdAt: at,
    });
    s = setPrinterCalibration(s, 'a', cal);
    s = activateSavedPrinter(s, 'c');
    expect(s.calibrationOverrides).toEqual({});
    expect(s.savedPrinters.find((p) => p.id === 'a')?.calibration).toEqual(cal);
  });

  it('adding a printer adopts an orphan Swift-era override instead of losing it', () => {
    const base: PrinterState = {
      ...defaultPrinterState(),
      calibrationOverrides: { hpLaserJet: cal },
    };
    const s = addSavedPrinter(base, {
      id: 'x',
      profileId: 'hpLaserJet',
      nickname: '',
      createdAt: at,
    });
    expect(activePrinter(s)?.calibration).toEqual(cal);
    expect(s.calibrationOverrides.hpLaserJet).toEqual(cal);
  });

  it('rename updates the mirror only for the active printer', () => {
    let s = renameSavedPrinter(twoPrinters(), 'b', ' Den ');
    expect(s.nickname).toBe('Office');
    expect(s.savedPrinters[1]?.nickname).toBe('Den');
    s = renameSavedPrinter(s, 'a', 'Shop');
    expect(s.nickname).toBe('Shop');
  });

  it('deleting the active printer activates the next, then falls back to the default profile', () => {
    let s = setPrinterCalibration(twoPrinters(), 'a', cal);
    s = deleteSavedPrinter(s, 'a');
    expect(s.activePrinterId).toBe('b');
    expect(s.selectedProfileId).toBe('canonPixmaG3411');
    expect(s.calibrationOverrides).toEqual({});
    s = deleteSavedPrinter(s, 'b');
    expect(s.savedPrinters).toEqual([]);
    expect(s.activePrinterId).toBeUndefined();
    expect(s.selectedProfileId).toBeUndefined();
    expect(activePrinterSelection(s)).toEqual({ profileId: 'brotherDCPT720DW' });
  });

  it('deleting an inactive printer leaves the active mirror alone', () => {
    const s = deleteSavedPrinter(setPrinterCalibration(twoPrinters(), 'a', cal), 'b');
    expect(s.activePrinterId).toBe('a');
    expect(s.calibrationOverrides.brotherDCPT720DW).toEqual(cal);
  });

  it('calibration set/clear round-trips and rejects values outside the protected window', () => {
    let s = setPrinterCalibration(twoPrinters(), 'a', cal);
    s = setPrinterCalibration(s, 'a', undefined);
    expect(activePrinter(s)?.calibration).toBeUndefined();
    expect(s.calibrationOverrides).toEqual({});
    expect(() => setPrinterCalibration(s, 'a', { ...cal, xMM: 15.5 })).toThrow();
    expect(() => setPrinterCalibration(s, 'a', { ...cal, scaleX: 1.04 })).toThrow();
    expect(() => setPrinterCalibration(s, 'a', { ...cal, yMM: Number.NaN })).toThrow();
  });

  it('unknown ids and duplicate ids fail loudly', () => {
    const s = twoPrinters();
    expect(() => activateSavedPrinter(s, 'nope')).toThrow();
    expect(() => deleteSavedPrinter(s, 'nope')).toThrow();
    expect(() =>
      addSavedPrinter(s, { id: 'a', profileId: 'hpLaserJet', nickname: '', createdAt: at }),
    ).toThrow();
  });

  it('activePrinterSelection feeds applyPrinterProfile (editor contract)', () => {
    const s = setPrinterCalibration(twoPrinters(), 'a', cal);
    const sel = activePrinterSelection(s);
    const out = applyPrinterProfile(defaultProjectSettings(), sel.profileId, {
      ...(sel.nickname ? { nickname: sel.nickname } : {}),
      ...(sel.measured ? { measured: sel.measured } : {}),
    });
    expect(out.backOffsetXMM).toBe(0.4);
    expect(out.backOffsetYMM).toBe(-0.2);
    expect(out.printerNickname).toBe('Office');
    expect(out.appliedPrinterProfileID).toBe('brotherDCPT720DW');
  });

  it('keeps reading a state written before saved printers existed', () => {
    const old = PrinterStateSchema.parse({
      schemaVersion: 1,
      selectedProfileId: 'hpLaserJet',
      calibrationOverrides: {},
      savedPrinters: [],
    });
    expect(old.activePrinterId).toBeUndefined();
    expect(activePrinterSelection(old).profileId).toBe('hpLaserJet');
  });
});
