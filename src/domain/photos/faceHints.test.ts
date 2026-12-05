import { photoHints, skinFace, type SmallRgba } from './faceHints';
import { faceFramingFit } from './layout';

const W = 120;
const H = 160;
const FULL = { width: 1200, height: 1600 };
type RGB = readonly [number, number, number];

/** A head-and-shoulders portrait: plain background, skin ellipse face and a neck below it. */
function portrait(
  options: { skin?: RGB; cy?: number; shade?: number; busy?: boolean; noFace?: boolean } = {},
): SmallRgba {
  const { skin = [224, 172, 140], cy = 62, shade = 1, busy = false, noFace = false } = options;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1)
    for (let x = 0; x < W; x += 1) {
      let c: RGB = [220, 225, 230];
      if (busy && x < 25 && y < 25 && Math.floor(x / 3) % 2 === 0) c = [40, 60, 30];
      const inFace = ((x - 60) / 22) ** 2 + ((y - cy) / 30) ** 2 <= 1;
      const inNeck = x >= 50 && x <= 70 && y > cy + 26 && y < cy + 55;
      if (!noFace && (inFace || inNeck)) {
        const k = x < 60 ? shade : 1;
        c = [skin[0] * k, skin[1] * k, skin[2] * k];
      }
      data.set([...c, 255], (y * W + x) * 4);
    }
  return { data, width: W, height: H };
}

describe('skinFace', () => {
  it('finds the face of light and dark skin and leaves out the neck', () => {
    for (const skin of [
      [224, 172, 140],
      [120, 75, 55],
    ] as const) {
      const face = skinFace(portrait({ skin }));
      expect(face?.x).toBeCloseTo(38 / W, 1);
      expect(face?.width).toBeCloseTo(45 / W, 1);
      expect(face?.y).toBeCloseTo(32 / H, 1);
      expect(face?.height ?? 1).toBeLessThanOrEqual((1.3 * 45) / H + 1e-9);
    }
  });

  it('finds nothing in a photo without skin', () => {
    expect(skinFace(portrait({ noFace: true }))).toBeUndefined();
  });
});

describe('photoHints', () => {
  const hints = (img: SmallRgba) => photoHints(img, skinFace(img), FULL);

  it('a well framed portrait on a plain background has no hints', () => {
    expect(hints(portrait())).toEqual([]);
  });

  it('flags a busy background in the upper corners, a side shadow and a cut head', () => {
    expect(hints(portrait({ busy: true }))).toEqual(['busyBackground']);
    expect(hints(portrait({ shade: 0.5 }))).toEqual(['sideShadow']);
    expect(hints(portrait({ cy: 24 }))).toContain('headCut');
  });

  it('says when the face cannot reach the framing target', () => {
    const face = { x: 0.4, y: 0.3, width: 0.1 };
    expect(faceFramingFit({ ...face, height: 0.08 }, FULL)).toBe('tooSmall');
    expect(faceFramingFit({ ...face, height: 0.6 }, FULL)).toBe('tooLarge');
    expect(faceFramingFit({ ...face, height: 0.36 }, FULL)).toBeUndefined();
  });
});
