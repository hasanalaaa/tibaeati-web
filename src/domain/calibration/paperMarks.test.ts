import type { LumaGrid } from '../scan/luma';
import { applyHomography, rectToQuad, type Quad, type XY } from '../scan/perspective';
import { MARK_RADIUS_MM, frontMarks, type MarkLayout } from './marks';
import { CaptureError, measureSide } from './paperMarks';

const A4 = { width: 210, height: 297 };

function invert(m: readonly number[]): number[] {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, i = 1] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [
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
}

/** Paper corners (TL, TR, BR, BL of the PAPER) in the photo, a camera tilted by `tilt` about x. */
function paperInPhoto(tilt: number, w: number, h: number, turned = false): Quad {
  const f = 0.8 * Math.max(w, h);
  const project = ([X, Y]: XY): XY => {
    const y = Y * Math.cos(tilt);
    const z = 420 + Y * Math.sin(tilt);
    return [w / 2 + (f * X) / z, h / 2 + (f * y) / z];
  };
  const hw = A4.width / 2;
  const hh = A4.height / 2;
  const q: Quad = [project([-hw, -hh]), project([hw, -hh]), project([hw, hh]), project([-hw, hh])];
  return turned ? [q[2], q[3], q[0], q[1]] : q;
}

/** Renders paper (with the marks printed at `printed`) on a dark table, 3 × 3 samples per pixel. */
function render(
  quad: Quad | undefined,
  printed: readonly XY[],
  w: number,
  h: number,
  table = 50,
): LumaGrid {
  const data = new Uint8Array(w * h);
  const back = quad && invert(rectToQuad(A4.width, A4.height, quad) ?? []);
  const n = 3;
  for (let y = 0; y < h; y += 1)
    for (let x = 0; x < w; x += 1) {
      let sum = 0;
      for (let sy = 0; sy < n; sy += 1)
        for (let sx = 0; sx < n; sx += 1) {
          const px = x + (sx + 0.5) / n;
          const py = y + (sy + 0.5) / n;
          const [u, v] = back
            ? applyHomography(back, px, py)
            : [(px / w) * A4.width, (py / h) * A4.height];
          const onPaper = u >= 0 && v >= 0 && u <= A4.width && v <= A4.height;
          // Squared distance, off-paper samples skipped: Math.hypot here made the photo render
          // ~3 s and pushed these tests past Vitest's 5 s timeout on CI.
          const dot =
            onPaper &&
            printed.some(([mx, my]) => (u - mx) ** 2 + (v - my) ** 2 <= MARK_RADIUS_MM ** 2);
          sum += !onPaper ? table : dot ? 25 : 238;
        }
      data[y * w + x] = sum / (n * n);
    }
  return { width: w, height: h, data };
}

function shrink(g: LumaGrid, k: number): LumaGrid {
  const w = Math.floor(g.width / k);
  const h = Math.floor(g.height / k);
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1)
    for (let x = 0; x < w; x += 1) {
      let s = 0;
      for (let j = 0; j < k; j += 1)
        for (let i = 0; i < k; i += 1) s += g.data[(y * k + j) * g.width + x * k + i] ?? 0;
      data[y * w + x] = s / (k * k);
    }
  return { width: w, height: h, data };
}

const layout = frontMarks(A4);
/** The printer put everything 1.2 mm right and 0.8 mm up. */
const shifted = (l: MarkLayout): XY[] => [...l.marks, l.orient].map(([x, y]) => [x + 1.2, y - 0.8]);

function expectMarks(found: readonly XY[], within: number) {
  found.forEach(([x, y], i) => {
    const [ex = 0, ey = 0] = layout.marks[i] ?? [];
    expect(Math.hypot(x - ex - 1.2, y - ey + 0.8)).toBeLessThan(within);
  });
}

describe('measureSide', () => {
  const W = 1536;
  const H = 1152;

  it('measures the marks in paper millimetres from a tilted phone photo', () => {
    const large = render(paperInPhoto(0.1, W, H), shifted(layout), W, H);
    const side = measureSide(shrink(large, 3), large, A4, layout);
    expect(side.edges).toBe('detected');
    expect(side.tiltDeg).toBeGreaterThan(3);
    expect(side.tiltDeg).toBeLessThan(8);
    expectMarks(side.marks, 0.25);
  });

  it('reads a sheet photographed upside down the right way round', () => {
    const large = render(paperInPhoto(0.05, W, H, true), shifted(layout), W, H);
    expectMarks(measureSide(shrink(large, 3), large, A4, layout).marks, 0.25);
  });

  it('takes a flatbed scan with no visible paper edge as the whole page', () => {
    const w = 1050;
    const h = 1485;
    const large = render(undefined, shifted(layout), w, h);
    const side = measureSide(shrink(large, 3), large, A4, layout);
    expect(side.edges).toBe('assumed');
    expectMarks(side.marks, 0.15);
  });

  it('refuses an oblique photo and a sheet without marks', () => {
    const oblique = render(paperInPhoto(0.4, W, H), shifted(layout), W, H);
    expect(() => measureSide(shrink(oblique, 3), oblique, A4, layout)).toThrow(
      new CaptureError('paperTilted'),
    );
    const blank = render(paperInPhoto(0.05, W, H), [], W, H);
    expect(() => measureSide(shrink(blank, 3), blank, A4, layout)).toThrow(
      new CaptureError('marksNotFound'),
    );
  });
});
