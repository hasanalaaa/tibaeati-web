import { paperPageSizePoints } from '../models/projectSettings';
import {
  TONE_STEPS,
  TONE_TEMPERATURES,
  applyTone,
  toneChoice,
  toneFor,
  toneStripSheet,
} from './tone';

const pixel = (r: number, g: number, b: number) => new Uint8ClampedArray([r, g, b, 200]);

describe('COLOR tone curves', () => {
  it('keeps paper white, black and alpha fixed for every strip cell', () => {
    for (let step = 1; step <= TONE_STEPS.length; step += 1) {
      for (const temperature of TONE_TEMPERATURES) {
        const white = pixel(255, 255, 255);
        const black = pixel(0, 0, 0);
        applyTone(white, toneFor(step, temperature));
        applyTone(black, toneFor(step, temperature));
        expect([...white]).toEqual([255, 255, 255, 200]);
        expect([...black]).toEqual([0, 0, 0, 200]);
      }
    }
  });

  it('is monotonic, darkens on the low rows and lightens on the high rows', () => {
    const mid = (step: number) => {
      const p = pixel(128, 128, 128);
      applyTone(p, toneFor(step, 'neutral'));
      return p[1] ?? 0;
    };
    expect(mid(1)).toBeLessThan(mid(2));
    expect(mid(2)).toBeLessThan(mid(3));
    expect(mid(3)).toBe(128);
    expect(mid(4)).toBeLessThan(mid(5));
    const ramp = new Uint8ClampedArray(256 * 4);
    for (let v = 0; v < 256; v += 1) ramp.set([v, v, v, 255], v * 4);
    applyTone(ramp, toneFor(1, 'warm'));
    for (let v = 1; v < 256; v += 1) {
      expect(ramp[v * 4] ?? 0).toBeGreaterThanOrEqual(ramp[(v - 1) * 4] ?? 0);
    }
  });

  it('warm adds red and removes blue; cool does the opposite', () => {
    const warm = pixel(128, 128, 128);
    const cool = pixel(128, 128, 128);
    applyTone(warm, toneFor(3, 'warm'));
    applyTone(cool, toneFor(3, 'cool'));
    expect(warm[0]).toBeGreaterThan(128);
    expect(warm[2]).toBeLessThan(128);
    expect(cool[0]).toBeLessThan(128);
    expect(cool[2]).toBeGreaterThan(128);
  });

  it('maps a stored tone back to its strip cell', () => {
    expect(toneChoice(toneFor(4, 'cool'))).toEqual({ step: 4, temperature: 'cool' });
    expect(toneChoice({ gamma: 1.05, contrast: 0, warmth: 0 })).toBeUndefined();
  });
});

describe('COLOR strip sheet', () => {
  for (const paper of ['a4', 'letter', 'a5'] as const) {
    it(`fits 15 numbered swatches on ${paper}`, () => {
      const sheet = toneStripSheet(paperPageSizePoints(paper));
      expect(sheet.swatches).toHaveLength(15);
      const images = sheet.ops.filter((op) => op.kind === 'image');
      expect(images).toHaveLength(15);
      for (const op of images) {
        expect(op.rect.x).toBeGreaterThanOrEqual(0);
        expect(op.rect.y).toBeGreaterThanOrEqual(0);
        expect(op.rect.x + op.rect.width).toBeLessThanOrEqual(sheet.pageSize.width);
        expect(op.rect.y + op.rect.height).toBeLessThanOrEqual(sheet.pageSize.height);
      }
    });
  }
});
