import type { Size } from '../geometry';
import {
  normalizeDuplexCalibration,
  type DuplexBindingEdge,
  type DuplexCalibrationTransform,
} from '../models/projectSettings';
import type { XY } from '../scan/perspective';

/**
 * CAL-2 (plan §5.12): the measured marks of the calibration sheet. Filled circles near the paper's
 * corners are located in PAPER millimetres (relative to the detected paper edges), so neither the
 * camera's scale nor a crooked photo enters the result. A fifth dot beside the top-left mark tells
 * which way up the sheet was photographed.
 */
export const MARK_RADIUS_MM = 2;
/** Marks sit this far inside the paper: clear of the 15 mm edge rulers and of printer margins. */
export const MARK_INSET_MM = 22;
/** The orientation dot is this far right of the top-left mark: outside every mark's search window. */
export const ORIENT_GAP_MM = 14;

export interface MarkLayout {
  /** Top-left, top-right, bottom-right, bottom-left, in page millimetres (top-left origin). */
  readonly marks: readonly [XY, XY, XY, XY];
  readonly orient: XY;
}

export function frontMarks(paper: Size): MarkLayout {
  const l = MARK_INSET_MM;
  const r = paper.width - MARK_INSET_MM;
  const t = MARK_INSET_MM;
  const b = paper.height - MARK_INSET_MM;
  return {
    marks: [
      [l, t],
      [r, t],
      [r, b],
      [l, b],
    ],
    orient: [l + ORIENT_GAP_MM, t],
  };
}

/** Turning the sheet over: the binding edge's axis is mirrored (as `mirror` in layout/duplex). */
export function mirrorPoint([x, y]: XY, paper: Size, edge: DuplexBindingEdge): XY {
  return edge === 'longEdge' ? [paper.width - x, y] : [x, paper.height - y];
}

/** A back-page point after the duplex calibration (scale about the page centre, then offset). */
export function calibratePoint(
  [x, y]: XY,
  paper: Size,
  calibration: DuplexCalibrationTransform,
): XY {
  const c = normalizeDuplexCalibration(calibration);
  return [
    paper.width / 2 + (x - paper.width / 2) * c.scaleX + c.offsetXMM,
    paper.height / 2 + (y - paper.height / 2) * c.scaleY + c.offsetYMM,
  ];
}

/**
 * Where the back page prints the marks, in the back page's own millimetres: every front mark
 * mirrored, then calibrated, exactly like a card's back (duplexBackRect). Ideal duplex = the back
 * marks, seen through the paper, sit on the front marks.
 */
export function backMarks(
  paper: Size,
  edge: DuplexBindingEdge,
  calibration: DuplexCalibrationTransform,
): MarkLayout {
  const front = frontMarks(paper);
  const place = (p: XY) => calibratePoint(mirrorPoint(p, paper, edge), paper, calibration);
  const [a, b, c, d] = front.marks;
  return { marks: [place(a), place(b), place(c), place(d)], orient: place(front.orient) };
}

/** Printed ÷ nominal mark spacing per axis: the printer's scale as seen against the paper edges. */
export function markSpacingRatio(marks: MarkLayout['marks'], layout: MarkLayout): XY {
  const spans = ([tl, tr, br, bl]: MarkLayout['marks']): XY => [
    (tr[0] - tl[0] + (br[0] - bl[0])) / 2,
    (bl[1] - tl[1] + (br[1] - tr[1])) / 2,
  ];
  const [mx, my] = spans(marks);
  const [nx, ny] = spans(layout.marks);
  return [mx / nx, my / ny];
}
