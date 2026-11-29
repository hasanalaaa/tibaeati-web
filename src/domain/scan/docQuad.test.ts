import { DOC_QUAD_MIN_CONFIDENCE, findDocQuad, insetQuad, orderCorners } from './docQuad';
import { applyHomography, rectToQuad, type Quad, type XY } from './perspective';

/** A 85.6 × 53.98 card tilted about two axes, seen by a pinhole camera with focal `f`. */
function photographedCard(tilt: number, yaw: number, f: number, w: number, h: number): Quad {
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

const W = 512;
const H = 384;
const CARD = 85.6 / 53.98;

/** A phone photo: a grainy wooden-ish table and the card, white with dark text bars. */
function photo(withCard: boolean, tilt = 0.5) {
  let seed = 9;
  const rnd = () => (seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31;
  const data = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1)
    for (let x = 0; x < W; x += 1)
      data[y * W + x] = 95 + 12 * Math.sin(x / 9 + y / 31) + 14 * rnd();
  const quad = photographedCard(tilt, 0.25, 600, W, H);
  if (withCard) {
    // Card space → image through the homography, 4 × 4 samples per pixel: a camera blurs edges,
    // and hard stair-stepped edges would vote for horizontal lines.
    const h = rectToQuad(856, 540, quad);
    if (!h) throw new Error('degenerate');
    const back = invert(h);
    const n = 4;
    for (let y = 0; y < H; y += 1)
      for (let x = 0; x < W; x += 1) {
        let sum = 0;
        for (let sy = 0; sy < n; sy += 1)
          for (let sx = 0; sx < n; sx += 1) {
            const [u, v] = applyHomography(back, x + (sx + 0.5) / n, y + (sy + 0.5) / n);
            const inside = u >= 0 && v >= 0 && u <= 856 && v <= 540;
            const bar = v > 120 && v < 420 && Math.floor(v / 40) % 2 === 0 && u > 300 && u < 780;
            sum += !inside ? (data[y * W + x] ?? 0) : bar ? 40 : 235;
          }
        data[y * W + x] = sum / (n * n);
      }
  }
  return { grid: { width: W, height: H, data }, quad };
}

function invert(m: readonly number[]): number[] {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, i = 1] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  const inv = [
    A,
    -(b * i - c * h),
    b * f - c * e,
    B,
    a * i - c * g,
    -(a * f - c * d),
    C,
    -(a * h - b * g),
    a * e - b * d,
  ].map((v) => v / det);
  const k = inv[8] ?? 1;
  return inv.map((v) => v / k);
}

describe('findDocQuad', () => {
  it('finds a tilted card on a textured table within 1 % of the photo', () => {
    const { grid, quad } = photo(true);
    const found = findDocQuad(grid, CARD);
    expect(found?.confidence).toBeGreaterThan(DOC_QUAD_MIN_CONFIDENCE);
    found?.quad.forEach(([x, y], i) => {
      const [ex, ey] = quad[i] ?? [0, 0];
      expect(Math.hypot(x - ex, y - ey)).toBeLessThan(0.01 * W);
    });
  });

  it('is not confident on a bare table', () => {
    const found = findDocQuad(photo(false).grid, CARD);
    expect(found === undefined || found.confidence < DOC_QUAD_MIN_CONFIDENCE).toBe(true);
  });

  it('orders corners clockwise from the top-left and insets in the card shape', () => {
    expect(
      orderCorners([
        [90, 80],
        [10, 10],
        [10, 80],
        [90, 10],
      ]),
    ).toEqual([
      [10, 10],
      [90, 10],
      [90, 80],
      [10, 80],
    ]);
    const [tl, tr, br] = insetQuad(1000, 750, CARD);
    expect((tr[0] - tl[0]) / (br[1] - tr[1])).toBeCloseTo(CARD, 6);
  });
});
