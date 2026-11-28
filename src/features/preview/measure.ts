import type { LayoutSlot } from '@/domain/layout/types';
import type { Size } from '@/domain/geometry';
import { pointsToMM } from '@/domain/units';

export interface SlotMeasurement {
  readonly widthMM: number;
  readonly heightMM: number;
  readonly leftMM: number;
  readonly topMM: number;
  readonly rightMM: number;
  readonly bottomMM: number;
}

/** A slot's size and its distance from each paper edge, in millimetres. */
export function measureSlot(slot: LayoutSlot, page: Size): SlotMeasurement {
  const { rect } = slot;
  return {
    widthMM: pointsToMM(rect.width),
    heightMM: pointsToMM(rect.height),
    leftMM: pointsToMM(rect.x),
    topMM: pointsToMM(rect.y),
    rightMM: pointsToMM(page.width - (rect.x + rect.width)),
    bottomMM: pointsToMM(page.height - (rect.y + rect.height)),
  };
}
