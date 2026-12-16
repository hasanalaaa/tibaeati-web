/**
 * SCAN-RES: how many real pixels per inch a scanned page can give, and why a cut card ends up at
 * the density it does. Pure maths, so the contract is tested without a browser.
 *
 * Three different numbers are kept apart on purpose:
 * - `fileDpi`: the page's pixels over its physical size (declared density, or an assumed paper
 *   width when the file says nothing). This is the most a card cut from it can honestly carry.
 * - `usableDpi`: what the decoder will hand over. A page decoded downscaled (memory cap) loses
 *   density before any card is cut.
 * - the output dpi of one card: `usableDpi`, further capped by the largest canvas the region may
 *   use and by `MAX_SCAN_DPI`. It is never above `fileDpi`: nothing is upscaled.
 */

const MM_PER_INCH = 25.4;

/** The highest density a cut card is produced at. */
export const MAX_SCAN_DPI = 1200;

/** Flatbed glass and paper short sides fall in this range; outside it a declared density is junk. */
export const PLAUSIBLE_SHORT_SIDE_MM = { min: 50, max: 330 } as const;

export type ScaleState = 'known' | 'assumed';

/**
 * Why a card is below the page's own density, most binding first:
 * `source` none (the card carries all the page has); `decode` the page was decoded downscaled;
 * `canvas` the region around the card would not fit one canvas at full density; `ceiling` the page
 * is denser than `MAX_SCAN_DPI`.
 */
export type ResolutionLimit = 'source' | 'decode' | 'canvas' | 'ceiling';

export interface ImageResolutionInput {
  /** Pixel size after EXIF orientation. */
  readonly width: number;
  readonly height: number;
  /** Declared density (PNG pHYs, JPEG JFIF), when present. */
  readonly declaredDpi?: number | undefined;
  /** Density known for certain (the PDF page an image came from): used as is, never second-guessed. */
  readonly knownDpi?: number | undefined;
  readonly assumedShortSideMM: number;
  /** Pixels the browser decoder may produce for the whole page. */
  readonly maxDecodePixels: number;
  /**
   * True when cards are read from the file itself, a region at a time, so the page-wide decode
   * cap does not bind them (PNG today, see `services/image/pngRegion`).
   */
  readonly regionDecode: boolean;
}

export interface ImageResolution {
  readonly widthMM: number;
  readonly heightMM: number;
  readonly fileDpi: number;
  readonly scale: ScaleState;
  /** Density available to a cut card before canvas and ceiling caps. */
  readonly usableDpi: number;
  /** True when `usableDpi` is below `fileDpi` because the page decode is downscaled. */
  readonly decodeLimited: boolean;
}

/** Scale in (0, 1] that brings width × height within `maxPixels`. */
const fitScale = (width: number, height: number, maxPixels: number): number =>
  width > 0 && height > 0 ? Math.min(1, Math.sqrt(maxPixels / (width * height))) : 1;

/**
 * A loose image is measured by its declared density when that gives a plausible page; otherwise its
 * short side is taken as `assumedShortSideMM`.
 */
export function imageResolution(input: ImageResolutionInput): ImageResolution {
  const { width, height, assumedShortSideMM, knownDpi } = input;
  const declaredDpi = knownDpi ?? input.declaredDpi;
  const short = Math.min(width, height);
  const declaredShortMM = declaredDpi ? (short / declaredDpi) * MM_PER_INCH : 0;
  const known =
    (knownDpi !== undefined && knownDpi > 0) ||
    (declaredShortMM >= PLAUSIBLE_SHORT_SIDE_MM.min &&
      declaredShortMM <= PLAUSIBLE_SHORT_SIDE_MM.max);
  const fileDpi = known && declaredDpi ? declaredDpi : short / (assumedShortSideMM / MM_PER_INCH);
  const k = input.regionDecode ? 1 : fitScale(width, height, input.maxDecodePixels);
  return {
    widthMM: (width / fileDpi) * MM_PER_INCH,
    heightMM: (height / fileDpi) * MM_PER_INCH,
    fileDpi,
    scale: known ? 'known' : 'assumed',
    usableDpi: fileDpi * k,
    decodeLimited: k < 1,
  };
}

export interface CardDpiInput {
  /** Density the page source hands over (`usableDpi`, or a PDF's native image density). */
  readonly usableDpi: number;
  readonly decodeLimited: boolean;
  /** The region rendered around the card, in millimetres (its bounding box plus a margin). */
  readonly regionWidthMM: number;
  readonly regionHeightMM: number;
  readonly canvasPixels: number;
  readonly maxDpi?: number;
}

export interface CardDpi {
  readonly dpi: number;
  readonly limit: ResolutionLimit;
}

/** The density one card is cut at, and the binding reason when it is below the page's own. */
export function cardDpi(input: CardDpiInput): CardDpi {
  const maxDpi = input.maxDpi ?? MAX_SCAN_DPI;
  const areaIn2 = (input.regionWidthMM / MM_PER_INCH) * (input.regionHeightMM / MM_PER_INCH);
  const canvasDpi = Math.sqrt(input.canvasPixels / Math.max(areaIn2, 1e-9));
  const dpi = Math.min(input.usableDpi, maxDpi, canvasDpi);
  let limit: ResolutionLimit = 'source';
  if (dpi === canvasDpi && canvasDpi < input.usableDpi) limit = 'canvas';
  else if (dpi === maxDpi && maxDpi < input.usableDpi) limit = 'ceiling';
  else if (input.decodeLimited) limit = 'decode';
  return { dpi, limit };
}

/** Pixel size of a physical length at `dpi`. */
export const pixelsAt = (mm: number, dpi: number): number => (mm * dpi) / MM_PER_INCH;
