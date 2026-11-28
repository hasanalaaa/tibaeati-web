import type { Rect } from '../geometry';
import type { LumaGrid } from './luma';

/** Max side of the luma grid: auto-calibration wizard / match verification (CalibrationSolver). */
export const WIZARD_MAX_SIDE = 640;
export const VERIFICATION_MAX_SIDE = 1600;

const DARK = 96;

/** Maximal index ranges where `profile[i] >= threshold`. */
function strongRuns(profile: Int32Array, threshold: number): (readonly [number, number])[] {
  const runs: [number, number][] = [];
  let start = -1;
  profile.forEach((v, i) => {
    if (v >= threshold) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      runs.push([start, i - 1]);
      start = -1;
    }
  });
  if (start >= 0) runs.push([start, profile.length - 1]);
  return runs;
}

/**
 * CalibrationSolver.detectReferenceFrame: the printed reference frame's bounding box from row and
 * column darkness profiles (pixels < 96; a row/column is "strong" at ≥ 35 % dark, min 12). Spans
 * the first to the last strong run on each axis, so a hollow frame and a filled block both work.
 * Returns the rect in SOURCE pixels (`sourceWidth × sourceHeight`), or null when there is none.
 */
export function detectFrame(
  grid: LumaGrid,
  sourceWidth: number,
  sourceHeight: number,
): Rect | null {
  const { width: tw, height: th, data } = grid;
  const rowDark = new Int32Array(th);
  const colDark = new Int32Array(tw);
  for (let y = 0; y < th; y += 1) {
    for (let x = 0; x < tw; x += 1) {
      if ((data[y * tw + x] ?? 255) < DARK) {
        rowDark[y] = (rowDark[y] ?? 0) + 1;
        colDark[x] = (colDark[x] ?? 0) + 1;
      }
    }
  }
  const rows = strongRuns(rowDark, Math.max(12, Math.trunc(tw * 0.35)));
  const cols = strongRuns(colDark, Math.max(12, Math.trunc(th * 0.35)));
  const top = rows[0];
  const bottom = rows.at(-1);
  const left = cols[0];
  const right = cols.at(-1);
  if (!top || !bottom || !left || !right) return null;
  if (!(bottom[1] - top[0] > 30 && right[1] - left[0] > 30)) return null;
  const sx = sourceWidth / tw;
  const sy = sourceHeight / th;
  return {
    x: left[0] * sx,
    y: top[0] * sy,
    width: (right[1] - left[0] + 1) * sx,
    height: (bottom[1] - top[0] + 1) * sy,
  };
}
