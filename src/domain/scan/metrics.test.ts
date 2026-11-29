import { lumaGrid } from './luma';
import { blockiness, measureQuality, qualityReasons } from './metrics';

const W = 1024;
const H = 646;
const PX_PER_MM = W / 85.6;

/** A white card with dark text-like bars; `light(x, y)` scales the levels (lighting). */
function card(light: (x: number, y: number) => number = () => 1): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1)
    for (let x = 0; x < W; x += 1) {
      const bar = y > 100 && y < 560 && x % 48 < 14 && Math.floor(y / 40) % 2 === 0;
      const v = (bar ? 30 : 240) * light(x, y);
      rgba.set([v, v, v, 255], (y * W + x) * 4);
    }
  return rgba;
}

function blur(rgba: Uint8ClampedArray, radius: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba);
  for (const horizontal of [true, false]) {
    const src = new Uint8ClampedArray(out);
    for (let y = 0; y < H; y += 1)
      for (let x = 0; x < W; x += 1) {
        let sum = 0;
        let n = 0;
        for (let k = -radius; k <= radius; k += 1) {
          const sx = horizontal ? Math.min(W - 1, Math.max(0, x + k)) : x;
          const sy = horizontal ? y : Math.min(H - 1, Math.max(0, y + k));
          sum += src[(sy * W + sx) * 4] ?? 0;
          n += 1;
        }
        const v = sum / n;
        out.set([v, v, v], (y * W + x) * 4);
      }
  }
  return out;
}

let seed = 3;
const gauss = () => {
  // Box-Muller from a small LCG: deterministic.
  const r = () => (seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31;
  return Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(2 * Math.PI * r());
};

const metrics = (rgba: Uint8ClampedArray) =>
  measureQuality(lumaGrid(rgba, W, H, 1024), PX_PER_MM, blockiness(rgba, W, H));

describe('quality@2 metrics', () => {
  it('a clean sharp scan has no reasons', () => {
    const m = metrics(card());
    expect(m.sharpnessMm).toBeLessThan(0.15);
    expect(m.noiseSigma).toBeLessThan(1);
    expect(qualityReasons(m)).toEqual([]);
  });

  it('measures blur as edge width in millimetres', () => {
    const m = metrics(blur(card(), 4));
    expect(m.sharpnessMm).toBeGreaterThan(0.3);
    expect(qualityReasons(m)).toContain('blurry');
  });

  it('estimates sensor noise near its true sigma', () => {
    const noisy = card();
    for (let i = 0; i < noisy.length; i += 4) {
      const v = (noisy[i] ?? 0) + 8 * gauss();
      noisy.set([v, v, v], i);
    }
    const m = metrics(noisy);
    expect(m.noiseSigma).toBeGreaterThan(6);
    expect(m.noiseSigma).toBeLessThan(10);
    expect(qualityReasons(m)).toContain('noisy');
  });

  it('flags a reflection inside the card, not white paper reaching its edge', () => {
    const shiny = card();
    for (let y = 250; y < 330; y += 1)
      for (let x = 600; x < 700; x += 1) shiny.set([255, 255, 255], (y * W + x) * 4);
    expect(qualityReasons(metrics(shiny))).toContain('glare');
    const paper = card(() => 255 / 240);
    expect(metrics(paper).glareRatio).toBe(0);
  });

  it('flags grey whites and a lamp lighting one end', () => {
    expect(qualityReasons(metrics(card(() => 0.55)))).toContain('dark');
    const uneven = metrics(card((x) => 1 - 0.35 * (x / W)));
    expect(uneven.illuminationVariance).toBeGreaterThan(0.18);
    expect(qualityReasons(uneven)).toContain('unevenLight');
  });

  it('sees 8 x 8 JPEG blocks', () => {
    const smooth = card((x, y) => 0.8 + 0.2 * Math.sin(x / 37) * Math.cos(y / 29));
    const blocky = new Uint8ClampedArray(smooth);
    for (let y = 0; y < H; y += 1)
      for (let x = 0; x < W; x += 1) {
        const src = ((y - (y % 8)) * W + (x - (x % 8))) * 4;
        blocky.set(smooth.subarray(src, src + 3), (y * W + x) * 4);
      }
    expect(blockiness(smooth, W, H)).toBeLessThan(1.2);
    expect(qualityReasons(metrics(blocky))).toContain('blocky');
  });
});
