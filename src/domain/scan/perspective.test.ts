import {
  applyHomography,
  docWarpSize,
  freeWarpSize,
  FREE_WARP_MAX_LONG,
  lanczosWarp,
  rectToQuad,
  rectifiedAspect,
  sideAspect,
} from './perspective';
import type { Quad, XY } from './perspective';

/** A 85.6 × 53.98 card tilted about the x axis (`tilt`) and the y axis (`yaw`), pinhole camera. */
function photographedCard(tilt: number, yaw = 0, f = 700, w = 1000, h = 750): Quad {
  // R = Rx(tilt) · Ry(yaw): a rigid rotation, so the card stays a true rectangle.
  const project = ([X0, Y]: XY): XY => {
    const X = X0 * Math.cos(yaw);
    const y = X0 * Math.sin(yaw) * Math.sin(tilt) + Y * Math.cos(tilt);
    const z = 260 - X0 * Math.sin(yaw) * Math.cos(tilt) + Y * Math.sin(tilt);
    return [w / 2 + (f * X) / z, h / 2 + (f * y) / z];
  };
  const hw = 85.6 / 2;
  const hh = 53.98 / 2;
  return [project([-hw, -hh]), project([hw, -hh]), project([hw, hh]), project([-hw, hh])];
}

describe('perspective', () => {
  it('maps the output rectangle onto the quad', () => {
    const quad: Quad = [
      [10, 20],
      [300, 40],
      [280, 220],
      [30, 200],
    ];
    const h = rectToQuad(100, 60, quad);
    expect(h).toBeDefined();
    if (!h) return;
    for (const [[u, v], [x, y]] of [
      [[0, 0], quad[0]],
      [[100, 0], quad[1]],
      [[100, 60], quad[2]],
      [[0, 60], quad[3]],
    ] as const) {
      const [px, py] = applyHomography(h, u, v);
      expect(px).toBeCloseTo(x, 6);
      expect(py).toBeCloseTo(y, 6);
    }
  });

  it('recovers the card aspect from a tilted photo where side lengths cannot', () => {
    const quad = photographedCard(0.6);
    expect(Math.abs(sideAspect(quad) / (85.6 / 53.98) - 1)).toBeGreaterThan(0.08);
    // One axis: the lens is assumed (0.8 × long side vs the true 0.7); only scoring uses it.
    expect(Math.abs(rectifiedAspect(quad, 1000, 750) / (85.6 / 53.98) - 1)).toBeLessThan(0.06);
    // Two axes: the focal length is measured from the quad, so the aspect is near exact.
    expect(rectifiedAspect(photographedCard(0.5, 0.4), 1000, 750)).toBeCloseTo(85.6 / 53.98, 2);
    // Straight on, both agree.
    expect(rectifiedAspect(photographedCard(0), 1000, 750)).toBeCloseTo(85.6 / 53.98, 3);
  });

  it('warps pixel-exactly through a whole-pixel shift and paints outside white', () => {
    const w = 30;
    const hgt = 20;
    const data = new Uint8ClampedArray(w * hgt * 4);
    for (let i = 0; i < w * hgt; i += 1) data.set([(i * 37) % 256, 0, 0, 255], i * 4);
    const src = { data, width: w, height: hgt };
    const h = rectToQuad(10, 5, [
      [5, 3],
      [15, 3],
      [15, 8],
      [5, 8],
    ]);
    if (!h) throw new Error('degenerate');
    const out = lanczosWarp(src, 10, 5, h, 1);
    for (let y = 0; y < 5; y += 1)
      for (let x = 0; x < 10; x += 1)
        expect(out.data[(y * 10 + x) * 4]).toBe(data[((y + 3) * w + x + 5) * 4]);
    const away = rectToQuad(2, 2, [
      [-50, -50],
      [-48, -50],
      [-48, -48],
      [-50, -48],
    ]);
    if (!away) throw new Error('degenerate');
    expect(lanczosWarp(src, 2, 2, away, 1).data[0]).toBe(255);
  });
});

describe('docWarpSize', () => {
  const card = { longMM: 85.6, shortMM: 53.98 };
  it('picks 300 dpi for a small card and 600 dpi when the photo has the detail', () => {
    const small = docWarpSize(photographedCard(0.3), 1000, 750, card);
    expect([small.width, small.height]).toEqual([1011, 638]);
    const big: Quad = [
      [0, 0],
      [2400, 0],
      [2400, 1513],
      [0, 1513],
    ];
    const large = docWarpSize(big, 3000, 2000, card);
    expect([large.width, large.height]).toEqual([2022, 1275]);
    expect(large.shrink).toBeCloseTo(2400 / 2022, 6);
  });

  it('turns the output with a card photographed upright', () => {
    const upright: Quad = [
      [0, 0],
      [300, 0],
      [300, 476],
      [0, 476],
    ];
    const size = docWarpSize(upright, 400, 600, card);
    expect(size.height).toBeGreaterThan(size.width);
  });
});

describe('freeWarpSize (DOCS-2 crop)', () => {
  it("keeps the outline's own aspect and the photo's detail, capped on the long side", () => {
    const flat: Quad = [
      [100, 100],
      [400, 100],
      [400, 300],
      [100, 300],
    ];
    expect(freeWarpSize(flat, 1000, 750)).toEqual({ width: 300, height: 200, shrink: 1 });
    const tall: Quad = [
      [0, 0],
      [3000, 0],
      [3000, 6000],
      [0, 6000],
    ];
    const capped = freeWarpSize(tall, 3000, 6000);
    expect([capped.width, capped.height]).toEqual([FREE_WARP_MAX_LONG / 2, FREE_WARP_MAX_LONG]);
    expect(capped.shrink).toBeCloseTo(6000 / FREE_WARP_MAX_LONG, 6);
  });
});
