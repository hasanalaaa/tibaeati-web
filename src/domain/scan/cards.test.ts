import {
  loneCardToCrop,
  backgroundColor,
  convexHull,
  detectCards,
  matchStandardSize,
  minAreaRect,
  pairBacks,
  quadToRect,
  rectCorners,
  refineRect,
  splitTouching,
} from './cards';
import type { RotatedRect } from './cards';

const PX_PER_MM = 4; // ~100 dpi keeps the fixtures small

type RGB = readonly [number, number, number];

function page(width: number, height: number, bg: RGB): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p += 1) data.set([...bg, 255], p * 4);
  return data;
}

/** Paints a rotated rectangle; `outline` draws a 2 px border in another colour. */
function paint(
  data: Uint8ClampedArray,
  width: number,
  rect: RotatedRect,
  fill: RGB,
  outline?: RGB,
): void {
  const height = data.length / 4 / width;
  const c = Math.cos(rect.angle);
  const s = Math.sin(rect.angle);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x + 0.5 - rect.cx;
      const dy = y + 0.5 - rect.cy;
      const u = dx * c + dy * s;
      const v = -dx * s + dy * c;
      const du = rect.width / 2 - Math.abs(u);
      const dv = rect.height / 2 - Math.abs(v);
      if (du < 0 || dv < 0) continue;
      const colour = outline && Math.min(du, dv) < 2 ? outline : fill;
      data.set([...colour, 255], (y * width + x) * 4);
    }
  }
}

const card = (cx: number, cy: number, angleDeg = 0, wMM = 85.6, hMM = 53.98): RotatedRect => ({
  cx,
  cy,
  width: wMM * PX_PER_MM,
  height: hMM * PX_PER_MM,
  angle: (angleDeg * Math.PI) / 180,
});

function expectClose(found: RotatedRect | undefined, want: RotatedRect, px = 3, deg = 0.6) {
  expect(found).toBeDefined();
  if (!found) return;
  expect(Math.abs(found.cx - want.cx)).toBeLessThan(px);
  expect(Math.abs(found.cy - want.cy)).toBeLessThan(px);
  expect(Math.abs(found.width - want.width)).toBeLessThan(px);
  expect(Math.abs(found.height - want.height)).toBeLessThan(px);
  expect(Math.abs(((found.angle - want.angle) * 180) / Math.PI)).toBeLessThan(deg);
}

describe('card detection', () => {
  const W = 840; // 210 mm
  const H = 1188; // 297 mm

  it('reads the lid colour from the page border', () => {
    const data = page(W, H, [250, 248, 245]);
    paint(data, W, card(420, 594), [20, 40, 160]);
    expect(backgroundColor(data, W, H)).toEqual([250, 248, 245]);
  });

  it('survives a page narrower than two border bands', () => {
    expect(backgroundColor(page(3, 3, [10, 10, 10]), 3, 3)).toEqual([10, 10, 10]);
  });

  it('finds several slightly rotated cards on a white lid, in reading order', () => {
    const data = page(W, H, [255, 255, 255]);
    const placed = [
      card(220, 200, 3),
      card(620, 210, -2.5),
      card(230, 600, 0.4),
      card(610, 640, 8),
    ];
    for (const r of placed) paint(data, W, r, [30, 90, 170]);
    const found = detectCards(data, W, H, PX_PER_MM);
    expect(found).toHaveLength(4);
    placed.forEach((want, i) => {
      expectClose(found[i]?.rect, want);
      expect(found[i]?.rectangularity).toBeGreaterThan(0.95);
    });
  });

  it('finds light cards on a dark open lid', () => {
    const data = page(W, H, [15, 15, 18]);
    const placed = [card(300, 300, -4, 90, 60), card(500, 800, 1.5)];
    for (const r of placed) paint(data, W, r, [235, 230, 220]);
    const found = detectCards(data, W, H, PX_PER_MM);
    expect(found).toHaveLength(2);
    placed.forEach((want, i) => expectClose(found[i]?.rect, want));
  });

  it('finds a white card that shows only as an outline on a white lid', () => {
    const data = page(W, H, [255, 255, 255]);
    const placed = card(420, 594, 2);
    paint(data, W, placed, [252, 252, 252], [190, 190, 190]);
    const found = detectCards(data, W, H, PX_PER_MM);
    expect(found).toHaveLength(1);
    expectClose(found[0]?.rect, placed);
  });

  it('splits two ID cards lying edge to edge', () => {
    const data = page(W, H, [255, 255, 255]);
    paint(data, W, card(420, 400, 0, 2 * 85.6, 53.98), [40, 120, 60]);
    const found = detectCards(data, W, H, PX_PER_MM);
    expect(found).toHaveLength(2);
    expectClose(found[0]?.rect, card(420 - 42.8 * PX_PER_MM, 400));
    expectClose(found[1]?.rect, card(420 + 42.8 * PX_PER_MM, 400));
  });

  it('ignores specks, thin lines and the full page', () => {
    const data = page(W, H, [255, 255, 255]);
    paint(data, W, card(100, 100, 0, 5, 5), [0, 0, 0]);
    paint(data, W, card(420, 1000, 0, 180, 1), [0, 0, 0]);
    expect(detectCards(data, W, H, PX_PER_MM)).toEqual([]);
    const full = page(W, H, [255, 255, 255]);
    paint(full, W, { cx: W / 2, cy: H / 2, width: W - 4, height: H - 4, angle: 0 }, [0, 0, 0]);
    expect(detectCards(full, W, H, PX_PER_MM)).toEqual([]);
  });
});

const rotated = (angle: number, cx = 0, cy = 0) =>
  (
    [
      [-50, -20],
      [50, -20],
      [50, 20],
      [-50, 20],
    ] as const
  ).map(
    ([u, v]) =>
      [
        cx + u * Math.cos(angle) - v * Math.sin(angle),
        cy + u * Math.sin(angle) + v * Math.cos(angle),
      ] as const,
  );

describe('rectangle geometry', () => {
  it('minAreaRect recovers size, centre and angle of a rotated rectangle', () => {
    const angle = (17 * Math.PI) / 180;
    const r = minAreaRect(convexHull(rotated(angle, 200, 100)));
    expect(r.width).toBeCloseTo(100, 6);
    expect(r.height).toBeCloseTo(40, 6);
    expect(r.angle).toBeCloseTo(angle, 6);
    expect(r.cx).toBeCloseTo(200, 6);
    expect(r.cy).toBeCloseTo(100, 6);
  });

  it('keeps the deskew angle within ±45° by swapping sides', () => {
    const angle = (70 * Math.PI) / 180;
    const r = minAreaRect(convexHull(rotated(angle)));
    expect(r.angle).toBeCloseTo(angle - Math.PI / 2, 6);
    expect(r.width).toBeCloseTo(40, 6);
    expect(r.height).toBeCloseTo(100, 6);
  });

  it('matches standard card sizes in either orientation', () => {
    expect(matchStandardSize(85.9, 54.2)?.id).toBe('unified');
    expect(matchStandardSize(60.4, 89.5)?.id).toBe('housing');
    expect(matchStandardSize(125, 88)).toBeUndefined();
  });

  it('leaves a single card whole', () => {
    expect(splitTouching(card(0, 0), PX_PER_MM)).toHaveLength(1);
  });

  it('splits three cards stacked in a column', () => {
    const parts = splitTouching(card(100, 300, 0, 85.6, 3 * 53.98), PX_PER_MM);
    expect(parts.map((p) => Math.round(p.cy))).toEqual([
      Math.round(300 - 53.98 * PX_PER_MM),
      300,
      Math.round(300 + 53.98 * PX_PER_MM),
    ]);
  });
});

describe('cards@2', () => {
  it('finds cards on a lid that darkens by 90 levels from one corner to the other', () => {
    const w = 840;
    const h = 1188;
    const data = page(w, h, [0, 0, 0]);
    for (let y = 0; y < h; y += 1)
      for (let x = 0; x < w; x += 1) {
        const lit = 245 - 90 * ((x / w + y / h) / 2);
        data.set([lit, lit, lit - 3, 255], (y * w + x) * 4);
      }
    const cards = [card(200, 200, 3), card(600, 950, -4)];
    paint(data, w, cards[0] ?? card(0, 0), [190, 60, 60]);
    paint(data, w, cards[1] ?? card(0, 0), [60, 60, 190]);
    const found = detectCards(data, w, h, PX_PER_MM);
    expect(found).toHaveLength(2);
    expectClose(found[0]?.rect, cards[0] ?? card(0, 0), 2);
    expectClose(found[1]?.rect, cards[1] ?? card(0, 0), 2);
  });

  it('refits the sides so a speck stuck to an edge does not stretch the card', () => {
    const truth = card(300, 300, 2);
    // Boundary of the card plus a 3 mm bump on its top side.
    const boundary: [number, number][] = [];
    const [a, b, c, d] = rectCorners(truth);
    for (const [p, q] of [
      [a, b],
      [b, c],
      [c, d],
      [d, a],
    ] as const) {
      if (!p || !q) continue;
      const steps = Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]));
      for (let i = 0; i < steps; i += 1)
        boundary.push([p[0] + ((q[0] - p[0]) * i) / steps, p[1] + ((q[1] - p[1]) * i) / steps]);
    }
    for (let i = 0; i < 8; i += 1) boundary.push([280 + i, 300 - truth.height / 2 - 12]);
    const rough = minAreaRect(convexHull(boundary));
    expect(rough.height - truth.height).toBeGreaterThan(5);
    const refined = refineRect(boundary, rough, PX_PER_MM);
    // Pixel centres: the refit adds the half pixel on each side back.
    expectClose(refined, { ...truth, width: truth.width + 1, height: truth.height + 1 }, 1, 0.1);
  });

  it('keeps the rough rectangle when a side has too few points', () => {
    const rough = card(300, 300);
    expect(refineRect([[300, 300 - rough.height / 2]], rough, PX_PER_MM)).toBeUndefined();
  });
});

describe('quadToRect', () => {
  const asQuad = (r: RotatedRect) => {
    const [a, b, c, d] = rectCorners(r);
    if (!a || !b || !c || !d) throw new Error('four corners');
    return [a, b, c, d] as const;
  };

  it('returns the rectangle its own corners came from', () => {
    const r = { cx: 80, cy: 120, width: 85.6, height: 53.98, angle: 0.2 };
    const back = quadToRect(asQuad(r));
    for (const key of ['cx', 'cy', 'width', 'height', 'angle'] as const)
      expect(back[key]).toBeCloseTo(r[key], 9);
  });

  it('averages a corner dragged slightly off the rectangle', () => {
    const [a, b, c, d] = asQuad({ cx: 50, cy: 50, width: 80, height: 50, angle: 0 });
    const r = quadToRect([a, [b[0] + 2, b[1]], c, d]);
    expect(r.width).toBeCloseTo(81, 6);
    expect(r.height).toBeCloseTo(50.02, 2);
    expect(r.cx).toBeCloseTo(50.5, 6);
    expect(Math.abs(r.angle)).toBeLessThan(0.03);
  });

  it('keeps the deskew within ±45° when the corners start on a short side', () => {
    const r = quadToRect([
      [0, 0],
      [0, 40],
      [-80, 40],
      [-80, 0],
    ]);
    expect(Math.abs(r.angle)).toBeLessThanOrEqual(Math.PI / 4);
    expect(Math.max(r.width, r.height)).toBeCloseTo(80, 6);
  });
});

describe('pairBacks', () => {
  const PAGE = { width: 840, height: 1188 };

  it('pairs each front with the back at its mirrored position', () => {
    const fronts = [card(200, 200), card(600, 200), card(200, 600)];
    // Backs on the other page: left and right swapped, listed in a different order.
    const backs = [card(640, 600), card(240, 210), card(645, 195)];
    expect(pairBacks(fronts, backs, PAGE, 'x')).toEqual([2, 1, 0]);
  });

  it('leaves extra fronts unpaired', () => {
    expect(pairBacks([card(200, 200), card(600, 200)], [card(640, 200)], PAGE, 'x')).toEqual([
      0, -1,
    ]);
  });

  it('mirrors up and down for cards turned top over bottom', () => {
    const fronts = [card(200, 200), card(200, 900)];
    const backs = [card(205, 290), card(195, 990)]; // page height 1188
    expect(pairBacks(fronts, backs, PAGE, 'y')).toEqual([1, 0]);
  });
});

describe('loneCardToCrop', () => {
  const a4 = { widthMM: 210, heightMM: 297, pxPerMM: 2 };
  const card = (wMM: number, hMM: number, rectangularity = 0.99) => ({
    rect: { cx: 100, cy: 100, width: wMM * 2, height: hMM * 2, angle: 0 },
    rectangularity,
  });

  it('offers the one clean standard card that leaves margin around it', () => {
    expect(loneCardToCrop([card(85.6, 54)], a4)).toEqual(card(85.6, 54).rect);
  });

  it('offers nothing for no card, two, a ragged or odd-sized one, or a picture already cropped', () => {
    expect(loneCardToCrop([], a4)).toBeUndefined();
    expect(loneCardToCrop([card(85.6, 54), card(85.6, 54)], a4)).toBeUndefined();
    expect(loneCardToCrop([card(85.6, 54, 0.85)], a4)).toBeUndefined();
    expect(loneCardToCrop([card(60, 40)], a4)).toBeUndefined();
    expect(
      loneCardToCrop([card(85.6, 54)], { widthMM: 90, heightMM: 58, pxPerMM: 2 }),
    ).toBeUndefined();
  });
});
