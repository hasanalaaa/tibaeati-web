import { describe, expect, it } from 'vitest';
import { lanczosRotate } from './resample';
import { planStrips, regionBandRows, rowsPerStrip, stripBox } from './strips';

function noise(width: number, height: number, seed = 7) {
  const data = new Uint8ClampedArray(width * height * 4);
  let x = seed;
  for (let i = 0; i < data.length; i += 1) {
    x = (x * 1103515245 + 12345) >>> 0;
    data[i] = i % 4 === 3 ? 255 : x >>> 24;
  }
  return { data, width, height };
}

/** The sub-image [x0, x1) × [y0, y1), clamped to the source; outside stays transparent black. */
function crop(src: ReturnType<typeof noise>, x0: number, y0: number, x1: number, y1: number) {
  const ax = Math.max(0, x0);
  const ay = Math.max(0, y0);
  const bx = Math.min(src.width, x1);
  const by = Math.min(src.height, y1);
  const w = bx - ax;
  const h = by - ay;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    data.set(
      src.data.subarray(((y + ay) * src.width + ax) * 4, ((y + ay) * src.width + bx) * 4),
      y * w * 4,
    );
  }
  return { image: { data, width: w, height: h }, ax, ay };
}

describe('SCAN-TILT strips', () => {
  for (const deg of [0.5, 7, 45, -30, 90]) {
    it(`joined strips equal one pass, bit for bit, at ${String(deg)}°`, () => {
      const src = noise(160, 140);
      const angle = (deg * Math.PI) / 180;
      const [W, H, cx, cy] = [61, 37, 80.3, 69.8];
      const whole = lanczosRotate(src, W, H, cx, cy, angle);
      const joined = new Uint8ClampedArray(W * H * 4);
      for (const strip of planStrips(W, H, cx, cy, angle, 6)) {
        const { image, ax, ay } = crop(src, strip.x0, strip.y0, strip.x1, strip.y1);
        const part = lanczosRotate(image, W, strip.rows, strip.cx - ax, strip.cy - ay, angle);
        joined.set(part.data, strip.row * W * 4);
      }
      expect(joined).toEqual(whole.data);
    });
  }

  it('an ID-1 card at 1200 dpi tilted 45° fits 12 MP strips', () => {
    const rows = rowsPerStrip(4044, 2550, Math.PI / 4, 12_000_000);
    expect(rows).toBeGreaterThan(500);
    expect(rows).toBeLessThan(2550);
    const box = stripBox(4044, rows, Math.PI / 4);
    expect(box.w * box.h).toBeLessThanOrEqual(12_000_000);
  });

  it('a straight or slightly tilted card needs one strip', () => {
    expect(rowsPerStrip(4044, 2550, 0, 12_000_000)).toBe(2550);
    expect(rowsPerStrip(4044, 2550, (2 * Math.PI) / 180, 12_000_000)).toBe(2550);
  });

  it('says 0 when even one row cannot fit', () => {
    expect(rowsPerStrip(20_000, 100, Math.PI / 4, 12_000_000)).toBe(0);
  });

  it('every planned strip rect fits the canvas cap after rounding (CI: 30° cut failed by a few px)', () => {
    for (const deg of [7, 30, 45, -60]) {
      const angle = (deg * Math.PI) / 180;
      const rows = rowsPerStrip(4044, 2550, angle, 12_000_000);
      for (const st of planStrips(4044, 2550, 2397.3, 2834.9, angle, rows)) {
        expect((st.x1 - st.x0) * (st.y1 - st.y0)).toBeLessThanOrEqual(12_000_000);
      }
    }
  });
});

describe('QA review: banded region reads keep the finer step', () => {
  it('splits an ID-1 card from a 1600 dpi page cut at 1200 into bands that each fit', () => {
    const budget = 6_000_000;
    const k = 1600 / 1200;
    const step = 1;
    // The card plus a 1 mm margin, in file pixels at 1600 dpi.
    const srcWidth = ((85.6 + 2) / 25.4) * 1600;
    const outRows = Math.round((55.98 / 25.4) * 1200);
    const band = regionBandRows(srcWidth, k, step, budget);
    expect(band).toBeGreaterThan(0);
    // Every band, padding included, fits the budget.
    const decodedRows = (band * k) / step + 6;
    expect((srcWidth / step + 5) * decodedRows).toBeLessThanOrEqual(budget);
    // A whole card at step 1 would not have fitted in one piece.
    expect(srcWidth * outRows * k).toBeGreaterThan(budget);
    expect(Math.ceil(outRows / band)).toBeGreaterThan(1);
  });

  it('never returns zero rows, even for a very wide region', () => {
    expect(regionBandRows(1e9, 2, 1, 1_000_000)).toBe(1);
  });
});
