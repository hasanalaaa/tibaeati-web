import type { DocOutline } from '@/services/image';
import type { Corners } from '@/ui';

/** The outline in editor units: the photo scaled so the card is about its real size in mm. */
export function outlineUnits(outline: DocOutline, longMM: number) {
  type P = readonly [number, number];
  const square = ([x, y]: P): P => [x, y / outline.aspect];
  const [tl, tr, br, bl] = outline.quad.map(square) as unknown as Corners;
  const d = (p: P, q: P) => Math.hypot(q[0] - p[0], q[1] - p[1]);
  const long = Math.max((d(tl, tr) + d(bl, br)) / 2, (d(tl, bl) + d(tr, br)) / 2);
  const scale = longMM / Math.max(long, 1e-6);
  const units = ([x, y]: P): P => [x * scale, y * scale];
  const corners: Corners = [units(tl), units(tr), units(br), units(bl)];
  return { width: scale, height: scale / outline.aspect, corners };
}
