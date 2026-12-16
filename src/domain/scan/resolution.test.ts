import { describe, expect, it } from 'vitest';
import { cardDpi, imageResolution, pixelsAt } from './resolution';

/** The decode and canvas caps of `services/image/budget` (kept as numbers: domain imports no services). */
const MAX_DECODE_PIXELS = 24_000_000;
const CANVAS_PIXEL_BUDGET = 12_000_000;

/** A4 at `dpi`, as a flatbed writes it (whole pixels). */
const a4 = (dpi: number) => ({
  width: Math.round(pixelsAt(210, dpi)),
  height: Math.round(pixelsAt(297, dpi)),
});
/** An ID-1 card (85.60 × 53.98 mm) with the 0.5 mm cutting margin on each side. */
const ID1_REGION = { regionWidthMM: 86.6, regionHeightMM: 54.98 };

const page = (dpi: number, regionDecode: boolean, declared = true) =>
  imageResolution({
    ...a4(dpi),
    declaredDpi: declared ? dpi : undefined,
    assumedShortSideMM: 210,
    maxDecodePixels: MAX_DECODE_PIXELS,
    regionDecode,
  });

const card = (dpi: number, regionDecode: boolean) => {
  const p = page(dpi, regionDecode);
  return cardDpi({ ...p, ...ID1_REGION, canvasPixels: CANVAS_PIXEL_BUDGET });
};

describe('SCAN-RES scanned page resolution', () => {
  it('A4 sizes match the plan numbers', () => {
    expect(a4(1200)).toEqual({ width: 9921, height: 14031 });
    expect(a4(600)).toEqual({ width: 4961, height: 7016 });
  });

  it('whole-page decode (1.9.3 behaviour): A4 at 600 and 1200 both fall to ~498 dpi', () => {
    // The page-wide 24 MP decode cap binds before any card is cut, whatever the card's size.
    for (const dpi of [600, 1200]) {
      const p = page(dpi, false);
      expect(p.fileDpi).toBeCloseTo(dpi, 6);
      expect(p.decodeLimited).toBe(true);
      expect(p.usableDpi).toBeGreaterThan(497);
      expect(p.usableDpi).toBeLessThan(499);
      expect(card(dpi, false)).toEqual({ dpi: p.usableDpi, limit: 'decode' });
    }
  });

  it('A4 at 300 is not decode limited and is never upscaled', () => {
    const p = page(300, false);
    expect(p.decodeLimited).toBe(false);
    expect(card(300, false)).toEqual({ dpi: p.fileDpi, limit: 'source' });
    expect(card(300, true).dpi).toBeCloseTo(300, 6);
  });

  it('region decode: an ID-1 card from an A4 1200 scan keeps 1200 real dpi', () => {
    const c = card(1200, true);
    expect(c.limit).toBe('source');
    expect(c.dpi).toBeCloseTo(1200, 6);
    // 85.60 × 53.98 mm at 1200 dpi: 4044 × 2550 px, about 10.3 MP.
    expect(Math.round(pixelsAt(85.6, c.dpi))).toBe(4044);
    expect(Math.round(pixelsAt(53.98, c.dpi))).toBe(2550);
  });

  it('region decode: a 600 dpi A4 scan keeps 600', () => {
    expect(card(600, true)).toEqual({ dpi: page(600, true).fileDpi, limit: 'source' });
  });

  it('a page denser than the ceiling is cut at 1200 and says why', () => {
    const p = page(2400, true);
    expect(cardDpi({ ...p, ...ID1_REGION, canvasPixels: CANVAS_PIXEL_BUDGET })).toEqual({
      dpi: 1200,
      limit: 'ceiling',
    });
  });

  it('a card tilted 45° needs a bigger region: the canvas cap binds below 1200', () => {
    // Bounding box of an ID-1 at 45°: (85.6 + 53.98) / √2 ≈ 98.7 mm square, plus the margin.
    const side = (85.6 + 53.98) / Math.SQRT2 + 1;
    const c = cardDpi({
      ...page(1200, true),
      regionWidthMM: side,
      regionHeightMM: side,
      canvasPixels: CANVAS_PIXEL_BUDGET,
    });
    expect(c.limit).toBe('canvas');
    expect(c.dpi).toBeGreaterThan(870);
    expect(c.dpi).toBeLessThan(890);
  });

  it('no density in the file: sized from the assumed paper width, marked assumed', () => {
    const p = page(600, true, false);
    expect(p.scale).toBe('assumed');
    expect(p.fileDpi).toBeCloseTo(600, 0);
    expect(p.widthMM).toBeCloseTo(210, 6);
  });

  it('a junk declared density (72 dpi camera tag) is ignored, not trusted', () => {
    const p = imageResolution({
      ...a4(600),
      declaredDpi: 72,
      assumedShortSideMM: 210,
      maxDecodePixels: MAX_DECODE_PIXELS,
      regionDecode: true,
    });
    expect(p.scale).toBe('assumed');
    expect(p.fileDpi).toBeCloseTo(600, 0);
  });

  it('90° orientation: axes follow the oriented pixel size', () => {
    const { width, height } = a4(600);
    const p = imageResolution({
      width: height,
      height: width,
      declaredDpi: 600,
      assumedShortSideMM: 210,
      maxDecodePixels: MAX_DECODE_PIXELS,
      regionDecode: true,
    });
    expect(p.widthMM).toBeCloseTo(297, 1);
    expect(p.heightMM).toBeCloseTo(210, 1);
  });

  it('a density known from the PDF page is trusted even outside flatbed sizes (A2)', () => {
    const p = imageResolution({
      width: Math.round(pixelsAt(420, 600)),
      height: Math.round(pixelsAt(594, 600)),
      knownDpi: 600,
      assumedShortSideMM: 210,
      maxDecodePixels: MAX_DECODE_PIXELS,
      regionDecode: true,
    });
    expect(p.scale).toBe('known');
    expect(p.widthMM).toBeCloseTo(420, 0);
  });
});
