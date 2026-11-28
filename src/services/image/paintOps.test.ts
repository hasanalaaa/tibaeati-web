import { mmToPoints } from '@/domain/units';
import type { LayoutSlot } from '@/domain/layout/types';
import {
  IDENTITY,
  clientToPagePoint,
  compositeSteps,
  duplexFlipMatrix,
  overlayGeometry,
  slotAtPoint,
} from './paintOps';

const size = { width: 200, height: 300 };

const slot = (x: number, y: number, width: number, height: number): LayoutSlot => ({
  cardID: 'c',
  kind: 'unified',
  sheetIndex: 0,
  slotIndex: 0,
  pageIndex: 0,
  rect: { x, y, width, height },
  nominalFrontRect: { x, y, width, height },
  isFront: true,
});

describe('duplexFlipMatrix', () => {
  it('mirrors left-right for the long edge and top-bottom for the short edge', () => {
    expect(duplexFlipMatrix('longEdge', size)).toEqual([-1, 0, 0, 1, 200, 0]);
    expect(duplexFlipMatrix('shortEdge', size)).toEqual([1, 0, 0, -1, 0, 300]);
  });

  it('maps the page corners onto each other', () => {
    const [a, , , d, e, f] = duplexFlipMatrix('longEdge', size);
    expect(a * 0 + e).toBe(200);
    expect(a * 200 + e).toBe(0);
    expect(d * 300 + f).toBe(300);
  });
});

describe('compositeSteps', () => {
  it('overlays the flipped back at the chosen opacity', () => {
    const steps = compositeSteps({ mode: 'overlay', opacity: 0.4, edge: 'longEdge' }, size);
    expect(steps).toEqual([
      { layer: 'front', alpha: 1, operation: 'source-over', matrix: IDENTITY },
      { layer: 'back', alpha: 0.4, operation: 'source-over', matrix: [-1, 0, 0, 1, 200, 0] },
    ]);
  });

  it('uses the difference operation in difference mode', () => {
    const steps = compositeSteps({ mode: 'difference', opacity: 1, edge: 'shortEdge' }, size);
    expect(steps.at(-1)).toMatchObject({ layer: 'back', operation: 'difference' });
  });

  it('draws only the back, opaque, in back-only mode', () => {
    const steps = compositeSteps({ mode: 'backOnly', opacity: 0.1, edge: 'longEdge' }, size);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ layer: 'back', alpha: 1 });
  });

  it('clamps opacity to 0...1', () => {
    const alpha = (opacity: number): number | undefined =>
      compositeSteps({ mode: 'overlay', opacity, edge: 'longEdge' }, size).at(-1)?.alpha;
    expect(alpha(5)).toBe(1);
    expect(alpha(-1)).toBe(0);
    expect(alpha(Number.NaN)).toBe(0);
  });
});

describe('clientToPagePoint', () => {
  it('scales the on-screen position to page points', () => {
    const box = { x: 10, y: 20, width: 100, height: 150 };
    expect(clientToPagePoint({ x: 60, y: 95 }, box, size)).toEqual({ x: 100, y: 150 });
    expect(clientToPagePoint({ x: 10, y: 20 }, box, size)).toEqual({ x: 0, y: 0 });
  });

  it('is safe for an empty box', () => {
    expect(clientToPagePoint({ x: 5, y: 5 }, { x: 0, y: 0, width: 0, height: 0 }, size)).toEqual({
      x: 0,
      y: 0,
    });
  });
});

describe('slotAtPoint', () => {
  const slots = [slot(10, 10, 50, 30), slot(70, 10, 50, 30)];
  it('finds the slot containing the point, edges included', () => {
    expect(slotAtPoint(slots, { x: 80, y: 20 })).toBe(slots[1]);
    expect(slotAtPoint(slots, { x: 10, y: 10 })).toBe(slots[0]);
    expect(slotAtPoint(slots, { x: 60, y: 40 })).toBe(slots[0]);
  });
  it('returns undefined over bare paper', () => {
    expect(slotAtPoint(slots, { x: 65, y: 20 })).toBeUndefined();
  });
});

describe('overlayGeometry', () => {
  it('insets the safe area by the configured millimetres', () => {
    const g = overlayGeometry([slot(100, 100, 200, 120)], size, 2.5);
    const inset = mmToPoints(2.5);
    expect(g.safeAreaRects[0]).toEqual({
      x: 100 + inset,
      y: 100 + inset,
      width: 200 - 2 * inset,
      height: 120 - 2 * inset,
    });
  });

  it('emits eight crop segments per slot and eight registration segments', () => {
    const g = overlayGeometry([slot(0, 0, 10, 10), slot(20, 0, 10, 10)], size, 0);
    expect(g.cropSegments).toHaveLength(16);
    expect(g.registrationSegments).toHaveLength(8);
    expect(g.slotRects).toHaveLength(2);
  });
});
