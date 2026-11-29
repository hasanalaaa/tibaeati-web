import { describe, expect, it } from 'vitest';
import { CANVAS_PIXEL_BUDGET, JOB_BYTE_BUDGET, fitSize, jobBytes, maxJobPixels } from './budget';

describe('byte budget', () => {
  it('keeps every job kind inside both the canvas cap and the byte budget', () => {
    for (const kind of ['canvas', 'analysis', 'enhance'] as const) {
      const px = maxJobPixels(kind);
      expect(px).toBeLessThanOrEqual(CANVAS_PIXEL_BUDGET);
      expect(jobBytes(kind, px)).toBeLessThanOrEqual(JOB_BYTE_BUDGET);
    }
  });

  it('fits by area and by long side, never upscales, never reaches 0 px', () => {
    const big = fitSize(9000, 7000, CANVAS_PIXEL_BUDGET, 8000);
    expect(big.width * big.height).toBeLessThanOrEqual(CANVAS_PIXEL_BUDGET);
    expect(big.width / big.height).toBeCloseTo(9000 / 7000, 2);
    expect(fitSize(20000, 100, CANVAS_PIXEL_BUDGET, 8000)).toEqual({ width: 8000, height: 40 });
    expect(fitSize(800, 600, CANVAS_PIXEL_BUDGET)).toEqual({ width: 800, height: 600 });
    expect(fitSize(100_000, 1, 1000).height).toBe(1);
  });
});
