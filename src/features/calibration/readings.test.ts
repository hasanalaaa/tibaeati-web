import {
  applyReading,
  clampScale,
  parseDecimal,
  scaleFromMeasured,
  validateCalibration,
  type Reading,
} from './readings';

const reading = (over: Partial<Reading>): Reading => ({
  horizontalMM: 0,
  verticalMM: 0,
  isRight: true,
  isDown: true,
  reverse: false,
  ...over,
});

describe('parseDecimal', () => {
  it('reads Latin and Arabic-Indic digits and decimal marks', () => {
    expect(parseDecimal('0.35')).toBe(0.35);
    expect(parseDecimal(' 1,5 ')).toBe(1.5);
    expect(parseDecimal('٠٫٣٥')).toBe(0.35);
    expect(parseDecimal('۱۲')).toBe(12);
    expect(parseDecimal('-0.2')).toBe(-0.2);
    expect(parseDecimal('.5')).toBe(0.5);
  });
  it('rejects anything else', () => {
    for (const bad of ['', ' ', 'abc', '1.2.3', '1e3', 'Infinity', '--1', '1 2']) {
      expect(parseDecimal(bad)).toBeUndefined();
    }
  });
});

describe('applyReading (DuplexCalibrationView.apply sign convention)', () => {
  it('right/down: X subtracts, Y adds', () => {
    expect(
      applyReading({ x: 0.15, y: -0.45 }, reading({ horizontalMM: 0.5, verticalMM: 0.25 })),
    ).toEqual({
      x: -0.35,
      y: -0.2,
    });
  });
  it('left/up flips both axes', () => {
    expect(
      applyReading(
        { x: 0, y: 0 },
        reading({ horizontalMM: 1, verticalMM: 2, isRight: false, isDown: false }),
      ),
    ).toEqual({ x: 1, y: -2 });
  });
  it('reverse inverts both again', () => {
    expect(
      applyReading({ x: 0, y: 0 }, reading({ horizontalMM: 1, verticalMM: 2, reverse: true })),
    ).toEqual({ x: 1, y: -2 });
  });
  it('a zero reading changes nothing', () => {
    expect(applyReading({ x: 0.3, y: -0.1 }, reading({}))).toEqual({ x: 0.3, y: -0.1 });
  });
});

describe('scale', () => {
  it('clamps to 0.97...1.03', () => {
    expect(clampScale(0.5)).toBe(0.97);
    expect(clampScale(2)).toBe(1.03);
    expect(clampScale(1.01)).toBe(1.01);
  });
  it('derives the correction from a measured length and flags clamping', () => {
    expect(scaleFromMeasured(1, 100, 100.5)).toEqual({ value: 0.995, scaled: false });
    // CAL-FIT: a 96 % print (Fit to page) is refused, not turned into a +4 % correction.
    expect(scaleFromMeasured(1, 150, 144)?.scaled).toBe(true);
    expect(scaleFromMeasured(1, 150, 147.06)).toEqual({ value: 1.02, scaled: false });
    expect(scaleFromMeasured(1.015, 150, 148.5)?.scaled).toBe(true);
    expect(scaleFromMeasured(1, 100, 0)).toBeUndefined();
    expect(scaleFromMeasured(1, 100, -5)).toBeUndefined();
  });
});

describe('validateCalibration', () => {
  it('accepts values inside the windows, including the edges', () => {
    expect(validateCalibration({ x: 15, y: -15, scaleX: 0.97, scaleY: 1.03 })).toEqual({
      xMM: 15,
      yMM: -15,
      scaleX: 0.97,
      scaleY: 1.03,
    });
  });
  it('rejects offsets beyond 15 mm and scales outside the window', () => {
    expect(validateCalibration({ x: 15.01, y: 0, scaleX: 1, scaleY: 1 })).toBeUndefined();
    expect(validateCalibration({ x: 0, y: -16, scaleX: 1, scaleY: 1 })).toBeUndefined();
    expect(validateCalibration({ x: 0, y: 0, scaleX: 1.031, scaleY: 1 })).toBeUndefined();
    expect(validateCalibration({ x: 0, y: 0, scaleX: 1, scaleY: 0.9 })).toBeUndefined();
  });
});
