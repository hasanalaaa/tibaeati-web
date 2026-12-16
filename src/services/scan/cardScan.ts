import { PDFDocument } from 'pdf-lib';
import { DomainError } from '@/domain/errors';
import {
  loneCardToCrop,
  matchStandardSize,
  rectCorners,
  type DetectedCard,
  type RotatedRect,
} from '@/domain/scan/cards';
import { isPhotographic } from '@/domain/scan/photographic';
import {
  MAX_SCAN_DPI,
  cardDpi,
  imageResolution,
  type ResolutionLimit,
  type ScaleState,
} from '@/domain/scan/resolution';
import {
  planStrips,
  regionBandRows,
  rowsPerStrip,
  stripBox,
  type StripSource,
} from '@/domain/scan/strips';
import { setJpegDpi, setPngDpi } from '@/lib/dpi';
import { context2d, createCanvas, encode, release } from '@/services/image/canvasOps';
import {
  CANVAS_PIXEL_BUDGET,
  decodeImage,
  findCards,
  probeImage,
  warpCard,
} from '@/services/image';
import { MAX_DECODE_PIXELS } from '@/services/image/budget';
import {
  decodePngRegion,
  readPngInfo,
  type DecodedRegion,
  type PngInfo,
} from '@/services/image/pngRegion';
import {
  MAX_PDF_IMAGE_PIXELS,
  bounded,
  openPdf,
  oversizeScanPages,
  validatePdf,
  type OversizePage,
} from '@/services/pdf';
import { pdfNativeDpi } from '@/services/pdf/nativeDpi';
import type { ExportFile } from '@/services/print';

/**
 * Scanned pages in, one image per card out, at the scan's own resolution. Detection runs on a
 * small overview in the render worker; each card is then cut from the source at native dpi and
 * deskewed once, so no pixel is resampled more than the rotation itself needs.
 */

const OVERVIEW_DPI = 200;
const OVERVIEW_MAX_PIXELS = 4_500_000;
/** Pages with no embedded image (born-digital PDFs) are rendered this sharp. */
const VECTOR_DPI = 600;
/** Below this the rotation is noise from detection; a pure crop keeps pixels bit-exact. */
const STRAIGHT_RADIANS = (0.1 * Math.PI) / 180;
/** Source kept around a card when cutting it, on each side. */
const CUT_MARGIN_MM = 0.5;
const JPEG_QUALITY = 0.95;
const MM_PER_INCH = 25.4;

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;

interface Region {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface Rendered {
  readonly image: CanvasImageSource;
  readonly width: number;
  readonly height: number;
  dispose(): void;
}

/**
 * Where a page's millimetres come from: `known` from a PDF page size or a plausible density in
 * the image file; `assumed` when an image says nothing, and its short side is taken as a paper
 * width (plan §5.1-4). The user sees which, and can change the assumed width.
 */
export type { ScaleState };

export const DEFAULT_ASSUMED_SHORT_SIDE_MM = 210;

/** One scanned page, whatever file it came from. Regions are in whole pixels at `dpi`. */
interface PageSource {
  readonly widthMM: number;
  readonly heightMM: number;
  readonly nativeDpi: number;
  /** The page is decoded downscaled: cards from it are below the file's own density. */
  readonly decodeLimited: boolean;
  readonly scale: ScaleState;
  render(region: Region, dpi: number): Promise<Rendered>;
}

export interface ScanPage {
  readonly index: number;
  readonly widthMM: number;
  readonly heightMM: number;
  /** Small PNG of the whole page for the review screen; card rectangles are in its pixels. */
  readonly overview: Blob;
  readonly overviewPxPerMM: number;
  readonly cards: readonly DetectedCard[];
  readonly scale: ScaleState;
}

export interface ExtractedCard {
  /** Upright, deskewed, lossless master. */
  readonly png: Blob;
  readonly dpi: number;
  /** Why `dpi` is below the page's own density (`source`: it is not). */
  readonly limit: ResolutionLimit;
  readonly widthMM: number;
  readonly heightMM: number;
}

export interface ScanSource {
  readonly pageCount: number;
  analyze(index: number): Promise<ScanPage>;
  /** `snap`: cut a near-standard card at its exact size. Off for a box the user drew. */
  extract(page: ScanPage, rect: RotatedRect, snap?: boolean): Promise<ExtractedCard>;
  close(): Promise<void>;
}

export const isPdfFile = (file: File) =>
  file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

async function pdfPages(
  file: File,
  slot: DecodeSlot = {},
): Promise<{ pages: PageSource[]; close: () => Promise<void> }> {
  await validatePdf(file);
  const stem = file.name.replace(/\.pdf$/i, '') || 'page';
  // One after another, not all at once: each holds the whole file and its object graph, and a
  // refusal here never leaves a pdf.js document open.
  const dpis = await pdfNativeDpi(file);
  const oversize = await oversizeScanPages(file, MAX_PDF_IMAGE_PIXELS, stem);
  if (oversize.some((p) => p?.kind === 'refused')) {
    throw new DomainError({ code: 'scanPdfImageUnsupported' });
  }
  const { doc, destroy } = await openPdf(file);
  const pages: PageSource[] = [];
  try {
    await pdfPageSources(doc, dpis, oversize, slot, pages);
  } catch (error) {
    await destroy();
    throw error;
  }
  return { pages, close: () => destroy() };
}

async function pdfPageSources(
  doc: Awaited<ReturnType<typeof openPdf>>['doc'],
  dpis: readonly number[],
  oversize: readonly (OversizePage | undefined)[],
  slot: DecodeSlot,
  pages: PageSource[],
): Promise<void> {
  for (let i = 0; i < doc.numPages; i += 1) {
    // SCAN-PDF: pdf.js would skip this page's image and render white; read the scan itself.
    const big = oversize[i];
    if (big?.kind === 'image') {
      pages.push(await imagePage(big.file, DEFAULT_ASSUMED_SHORT_SIDE_MM, slot, big.dpi));
      continue;
    }
    const page = await doc.getPage(i + 1);
    const base = page.getViewport({ scale: 1 });
    const native = dpis[i] ?? 0;
    pages.push({
      widthMM: (base.width / 72) * MM_PER_INCH,
      heightMM: (base.height / 72) * MM_PER_INCH,
      nativeDpi: native > 0 ? native : VECTOR_DPI,
      decodeLimited: false,
      scale: 'known',
      async render(region, dpi) {
        const viewport = page.getViewport({
          scale: dpi / 72,
          offsetX: -region.x,
          offsetY: -region.y,
        });
        const canvas = document.createElement('canvas');
        canvas.width = region.width;
        canvas.height = region.height;
        try {
          const task = page.render({ canvas, viewport });
          await bounded(task.promise, () => {
            task.cancel();
          });
        } catch (error) {
          release(canvas);
          throw error;
        }
        return {
          image: canvas,
          width: canvas.width,
          height: canvas.height,
          dispose: () => {
            release(canvas);
          },
        };
      },
    });
  }
}

/**
 * The one decoded image kept in memory (plan §5.1-5, decode once per page): pages are analysed
 * and cut one after another, so a single slot holds each page once per pass while bounding memory
 * to one bitmap. Decoding the whole file applies EXIF orientation first; cropping a sub-rectangle
 * inside createImageBitmap is not used, as browsers disagree on whether that crop is taken before
 * or after the rotation.
 */
interface DecodeSlot {
  file?: File | undefined;
  bitmap?: Promise<ImageBitmap> | undefined;
}

function decodedIn(slot: DecodeSlot, file: File): Promise<ImageBitmap> {
  if (slot.file !== file || !slot.bitmap) {
    releaseSlot(slot);
    slot.file = file;
    slot.bitmap = decodeImage(file);
  }
  return slot.bitmap;
}

function releaseSlot(slot: DecodeSlot): void {
  const old = slot.bitmap;
  slot.file = undefined;
  slot.bitmap = undefined;
  void old?.then(
    (b) => {
      b.close();
    },
    () => undefined,
  );
}

/** Region-decoded pixels drawn on a canvas of exactly `region`, white where the page ends. */
/** Part of a decoded block, in its own pixels (may run past its edge: the browser clips it). */
interface SubRect {
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
}

/**
 * QA review: block averages start on the page's own `step` grid, so neighbouring strips and
 * bands average the same pixels together and join without a seam.
 */
const onGrid = (x: number, step: number): number => Math.max(0, Math.floor(x / step) * step);

/**
 * QA-REV: the region read at `step` in horizontal bands (each fits half the canvas budget, so
 * the output and one band fit together) and drawn into one output canvas. Every band is padded
 * with real rows and clipped to its own output rows, so the joins have no seam.
 */
async function bandedRegion(
  file: Blob,
  info: PngInfo,
  pageWidth: number,
  pageHeight: number,
  region: Region,
  src: { x: number; y: number; width: number; height: number },
  k: number,
  step: number,
): Promise<AnyCanvas> {
  const out = createCanvas(region.width, region.height);
  try {
    const ctx = context2d(out);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, region.width, region.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const pad = 2 * step;
    const x0 = onGrid(Math.floor(src.x) - pad, step);
    const x1 = Math.min(pageWidth, Math.ceil(src.x + src.width) + pad);
    const band = regionBandRows(x1 - x0, k, step, CANVAS_PIXEL_BUDGET / 2);
    for (let oy = 0; oy < region.height; oy += band) {
      const rows = Math.min(band, region.height - oy);
      const sy = src.y + oy * k;
      const y0 = onGrid(Math.floor(sy) - pad, step);
      const y1 = Math.min(pageHeight, Math.ceil(sy + rows * k) + pad);
      const decoded = await decodePngRegion(
        file,
        info,
        { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
        { step },
      );
      if (decoded.width === 0 || decoded.height === 0) continue;
      const tmp = createCanvas(decoded.width, decoded.height);
      try {
        context2d(tmp).putImageData(
          new ImageData(decoded.rgba, decoded.width, decoded.height),
          0,
          0,
        );
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, oy, region.width, rows);
        ctx.clip();
        ctx.drawImage(
          tmp,
          (src.x - x0) / step,
          (sy - y0) / step,
          src.width / step,
          (rows * k) / step,
          0,
          oy,
          region.width,
          rows,
        );
        ctx.restore();
      } finally {
        release(tmp);
      }
    }
    return out;
  } catch (error) {
    release(out);
    throw error;
  }
}

function regionCanvas(decoded: DecodedRegion, region: Region, from?: SubRect): AnyCanvas {
  const canvas = createCanvas(region.width, region.height);
  try {
    const ctx = context2d(canvas);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, region.width, region.height);
    if (decoded.width === 0 || decoded.height === 0) return canvas;
    const data = new ImageData(decoded.rgba, decoded.width, decoded.height);
    if (!from) {
      // Through a canvas so transparent pixels land on white, not replace it.
      const tmp = createCanvas(decoded.width, decoded.height);
      try {
        context2d(tmp).putImageData(data, 0, 0);
        ctx.drawImage(tmp, 0, 0);
      } finally {
        release(tmp);
      }
      return canvas;
    }
    const tmp = createCanvas(decoded.width, decoded.height);
    try {
      context2d(tmp).putImageData(data, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(tmp, from.sx, from.sy, from.sw, from.sh, 0, 0, region.width, region.height);
    } finally {
      release(tmp);
    }
    return canvas;
  } catch (error) {
    release(canvas);
    throw error;
  }
}

/** A canvas-backed `Rendered`. */
const renderedCanvas = (canvas: AnyCanvas): Rendered => ({
  image: canvas,
  width: canvas.width,
  height: canvas.height,
  dispose: () => {
    release(canvas);
  },
});

/**
 * A loose image is measured by its declared density when that gives a plausible page; otherwise
 * its short side is taken as `assumedShortSideMM` (A4 by default: what a flatbed scans).
 * ponytail: EXIF XResolution is not read; scanner apps write JFIF or pHYs, cameras write 72 dpi.
 *
 * SCAN-RES: a page too big to decode whole (A4 above ~498 dpi) loses density before any card is
 * cut. A plain PNG is then read from the file a region at a time (`pngRegion`): the overview by
 * block averaging, each card at the file's own density. Other formats keep the downscaled decode,
 * and the card says so (`limit: 'decode'`).
 */
async function imagePage(
  file: File,
  assumedShortSideMM: number,
  slot: DecodeSlot,
  /** Density known from elsewhere (the PDF page the image came from). */
  knownDpi?: number,
): Promise<PageSource> {
  const probe = await probeImage(file).catch(() => undefined);
  let width = probe?.width ?? 0;
  let height = probe?.height ?? 0;
  if (!width || !height) {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
      throw new DomainError({ code: 'imageDecodingFailed' });
    });
    ({ width, height } = bitmap);
    bitmap.close();
  }
  const oversize = width * height > MAX_DECODE_PIXELS;
  const png = oversize && probe?.format === 'png' ? await readPngInfo(file) : undefined;
  const byRegion =
    png?.regionReadable === true && png.width === width && png.height === height ? png : undefined;
  const res = imageResolution({
    width,
    height,
    declaredDpi: probe?.dpi,
    knownDpi,
    assumedShortSideMM,
    maxDecodePixels: MAX_DECODE_PIXELS,
    regionDecode: byRegion !== undefined,
  });
  const { widthMM, heightMM, fileDpi } = res;
  return {
    widthMM,
    heightMM,
    nativeDpi: res.usableDpi,
    decodeLimited: res.decodeLimited,
    scale: res.scale,
    async render(region, dpi) {
      if (byRegion) {
        // File pixels per output pixel.
        const k = fileDpi / dpi;
        const src = {
          x: region.x * k,
          y: region.y * k,
          width: region.width * k,
          height: region.height * k,
        };
        const exact = Math.abs(k - 1) < 1e-6;
        const pixelsAtStep = (s: number) => (src.width / s + 5) * (src.height / s + 5);
        // The finest whole-pixel block average; read in bands when it does not fit one canvas.
        const step = exact ? 1 : Math.max(1, Math.floor(k));
        if (exact) {
          return renderedCanvas(
            regionCanvas(await decodePngRegion(file, byRegion, region), region),
          );
        }
        if (k >= 1 && pixelsAtStep(step) > CANVAS_PIXEL_BUDGET) {
          // QA-REV: e.g. a 1600 dpi page cut at 1200 (k = 1.33). One canvas at step 1 is too big;
          // step 2 would keep only 800 dpi of detail while the card says 1200. Read step 1 in
          // horizontal bands instead, each with real neighbour rows, drawn into one output.
          return renderedCanvas(
            await bandedRegion(file, byRegion, width, height, region, src, k, step),
          );
        }
        if (k >= 1) {
          // Decode whole blocks a little past the rect (real neighbours for the resampler), then
          // draw exactly the rect: every region maps page pixels the same way, so the strips of
          // a tilted card line up even when k is not a whole number.
          const pad = 2 * step;
          const x0 = onGrid(Math.floor(src.x) - pad, step);
          const y0 = onGrid(Math.floor(src.y) - pad, step);
          const x1 = Math.min(width, Math.ceil(src.x + src.width) + pad);
          const y1 = Math.min(height, Math.ceil(src.y + src.height) + pad);
          const decoded = await decodePngRegion(
            file,
            byRegion,
            { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
            { step },
          );
          return renderedCanvas(
            regionCanvas(decoded, region, {
              sx: (src.x - x0) / step,
              sy: (src.y - y0) / step,
              sw: src.width / step,
              sh: src.height / step,
            }),
          );
        }
      }
      const bitmap = await decodedIn(slot, file);
      // Source pixels per output pixel, from the bitmap actually decoded.
      const k = bitmap.width / (widthMM / MM_PER_INCH) / dpi;
      const canvas = createCanvas(region.width, region.height);
      try {
        const ctx = context2d(canvas);
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, region.width, region.height);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(
          bitmap,
          region.x * k,
          region.y * k,
          region.width * k,
          region.height * k,
          0,
          0,
          region.width,
          region.height,
        );
      } catch (error) {
        release(canvas);
        throw error;
      }
      return renderedCanvas(canvas);
    },
  };
}

const px = (mm: number, dpi: number) => (mm * dpi) / MM_PER_INCH;

/** The whole page, in pixels, at `dpi`. */
const fullRegion = (page: PageSource, dpi: number): Region => ({
  x: 0,
  y: 0,
  width: Math.max(1, Math.floor(px(page.widthMM, dpi))),
  height: Math.max(1, Math.floor(px(page.heightMM, dpi))),
});

/** Draws `rendered` on a white canvas of the same size and hands the canvas to `then`. */
async function onWhite<T>(rendered: Rendered, then: (canvas: AnyCanvas) => Promise<T>) {
  const canvas = createCanvas(rendered.width, rendered.height);
  try {
    const ctx = context2d(canvas);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(rendered.image, 0, 0);
    return await then(canvas);
  } finally {
    rendered.dispose();
    release(canvas);
  }
}

async function analyze(page: PageSource, index: number): Promise<ScanPage> {
  const areaIn2 = (page.widthMM / MM_PER_INCH) * (page.heightMM / MM_PER_INCH);
  const dpi = Math.min(OVERVIEW_DPI, page.nativeDpi, Math.sqrt(OVERVIEW_MAX_PIXELS / areaIn2));
  const rendered = await page.render(fullRegion(page, dpi), dpi);
  const overviewPxPerMM = rendered.width / page.widthMM;
  const overview = await onWhite(rendered, (canvas) => encode(canvas, 'image/png'));
  const cards = await findCards(overview, overviewPxPerMM);
  return {
    index,
    widthMM: page.widthMM,
    heightMM: page.heightMM,
    overview,
    overviewPxPerMM,
    cards,
    scale: page.scale,
  };
}

async function extract(
  source: PageSource,
  page: ScanPage,
  rect: RotatedRect,
  snap: boolean,
): Promise<ExtractedCard> {
  const k = 1 / page.overviewPxPerMM; // overview px -> mm
  const measured = { width: rect.width * k, height: rect.height * k };
  // A standard card is cut at its exact size around the detected centre: the measured box also
  // holds the soft edge pixels and comes out a few tenths of a millimetre too big.
  const standard = snap ? matchStandardSize(measured.width, measured.height) : undefined;
  const landscape = measured.width >= measured.height;
  const mm: RotatedRect = {
    cx: rect.cx * k,
    cy: rect.cy * k,
    width: standard ? (landscape ? standard.widthMM : standard.heightMM) : measured.width,
    height: standard ? (landscape ? standard.heightMM : standard.widthMM) : measured.height,
    angle: Math.abs(rect.angle) < STRAIGHT_RADIANS ? 0 : rect.angle,
  };
  if (mm.angle !== 0) return extractTilted(source, mm);
  const corners = rectCorners(mm);
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  const x0 = Math.max(0, Math.min(...xs) - CUT_MARGIN_MM);
  const y0 = Math.max(0, Math.min(...ys) - CUT_MARGIN_MM);
  const x1 = Math.min(source.widthMM, Math.max(...xs) + CUT_MARGIN_MM);
  const y1 = Math.min(source.heightMM, Math.max(...ys) + CUT_MARGIN_MM);
  const { dpi, limit } = cardDpi({
    usableDpi: source.nativeDpi,
    decodeLimited: source.decodeLimited,
    regionWidthMM: x1 - x0,
    regionHeightMM: y1 - y0,
    canvasPixels: CANVAS_PIXEL_BUDGET,
  });

  const left = Math.floor(px(x0, dpi));
  const top = Math.floor(px(y0, dpi));
  const region: Region = {
    x: left,
    y: top,
    width: Math.max(1, Math.ceil(px(x1, dpi)) - left),
    height: Math.max(1, Math.ceil(px(y1, dpi)) - top),
  };
  const width = Math.max(1, Math.round(px(mm.width, dpi)));
  const height = Math.max(1, Math.round(px(mm.height, dpi)));
  const cx = px(mm.cx, dpi) - region.x;
  const cy = px(mm.cy, dpi) - region.y;

  const rendered = await source.render(region, dpi);
  const canvas = createCanvas(width, height);
  try {
    const ctx = context2d(canvas);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // Whole-pixel offset: a straight copy, no resampling.
    ctx.drawImage(rendered.image, Math.round(width / 2 - cx), Math.round(height / 2 - cy));
    const png = await encode(canvas, 'image/png');
    return {
      png,
      dpi,
      limit,
      widthMM: (width / dpi) * MM_PER_INCH,
      heightMM: (height / dpi) * MM_PER_INCH,
    };
  } finally {
    rendered.dispose();
    release(canvas);
  }
}

/**
 * SCAN-TILT: a tilted card, deskewed with its one Lanczos-3 resampling in the render worker. The
 * density is capped by the card itself, not by its bounding box: the source is read in strips
 * (`domain/scan/strips`) that each fit one canvas and join without a seam.
 */
async function extractTilted(source: PageSource, mm: RotatedRect): Promise<ExtractedCard> {
  let { dpi, limit } = cardDpi({
    usableDpi: source.nativeDpi,
    decodeLimited: source.decodeLimited,
    regionWidthMM: mm.width + 2 * CUT_MARGIN_MM,
    regionHeightMM: mm.height + 2 * CUT_MARGIN_MM,
    canvasPixels: CANVAS_PIXEL_BUDGET,
  });
  const size = (d: number) => ({
    width: Math.max(1, Math.round(px(mm.width, d))),
    height: Math.max(1, Math.round(px(mm.height, d))),
  });
  let { width, height } = size(dpi);
  let rows = rowsPerStrip(width, height, mm.angle, CANVAS_PIXEL_BUDGET);
  if (rows === 0) {
    // Even one row's source would not fit a canvas (a very wide free-size piece): go lower.
    const box = stripBox(width, 1, mm.angle);
    dpi *= Math.sqrt(CANVAS_PIXEL_BUDGET / (box.w * box.h)) * 0.98;
    limit = 'canvas';
    ({ width, height } = size(dpi));
    rows = Math.max(1, rowsPerStrip(width, height, mm.angle, CANVAS_PIXEL_BUDGET));
  }
  const pageW = Math.ceil(px(source.widthMM, dpi));
  const pageH = Math.ceil(px(source.heightMM, dpi));
  const strips = planStrips(width, height, px(mm.cx, dpi), px(mm.cy, dpi), mm.angle, rows);

  const warpStrip = async (strip: StripSource): Promise<Blob | undefined> => {
    const x = Math.max(0, strip.x0);
    const y = Math.max(0, strip.y0);
    const w = Math.min(pageW, strip.x1) - x;
    const h = Math.min(pageH, strip.y1) - y;
    if (w <= 0 || h <= 0) return undefined; // wholly off the page: stays white
    const rendered = await source.render({ x, y, width: w, height: h }, dpi);
    return onWhite(rendered, (canvas) =>
      warpCard({
        rgba: context2d(canvas).getImageData(0, 0, w, h).data,
        width: w,
        height: h,
        out: { width, height: strip.rows },
        cx: strip.cx - x,
        cy: strip.cy - y,
        angle: mm.angle,
      }),
    );
  };

  const result = (png: Blob): ExtractedCard => ({
    png,
    dpi,
    limit,
    widthMM: (width / dpi) * MM_PER_INCH,
    heightMM: (height / dpi) * MM_PER_INCH,
  });
  const [only] = strips;
  if (strips.length === 1 && only) {
    const png = await warpStrip(only);
    if (png) return result(png);
  }
  const canvas = createCanvas(width, height);
  try {
    const ctx = context2d(canvas);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    for (const strip of strips) {
      const png = await warpStrip(strip);
      if (!png) continue;
      const bitmap = await createImageBitmap(png);
      try {
        ctx.drawImage(bitmap, 0, strip.row);
      } finally {
        bitmap.close();
      }
    }
    return result(await encode(canvas, 'image/png'));
  } finally {
    release(canvas);
  }
}

/**
 * PDFs (every page) and images (one page each), in the order picked. `assumedShortSideMM` sizes
 * images that declare no usable density.
 */
export async function openScanSource(
  files: readonly File[],
  assumedShortSideMM: number = DEFAULT_ASSUMED_SHORT_SIDE_MM,
): Promise<ScanSource> {
  const pages: PageSource[] = [];
  const slot: DecodeSlot = {};
  const closers: (() => Promise<void>)[] = [
    () => {
      releaseSlot(slot);
      return Promise.resolve();
    },
  ];
  const closeAll = async () => {
    await Promise.all(closers.map((close) => close()));
  };
  try {
    for (const file of files) {
      if (isPdfFile(file)) {
        const pdf = await pdfPages(file, slot);
        closers.push(pdf.close);
        pages.push(...pdf.pages);
      } else if (file.type.startsWith('image/')) {
        pages.push(await imagePage(file, assumedShortSideMM, slot));
      } else {
        throw new DomainError({ code: 'unsupportedFileType' });
      }
    }
  } catch (error) {
    await closeAll();
    throw error;
  }
  const pageAt = (index: number) => {
    const page = pages[index];
    if (!page) throw new RangeError(`no page ${String(index)}`);
    return page;
  };
  return {
    pageCount: pages.length,
    analyze: (index) => analyze(pageAt(index), index),
    extract: (page, rect, snap = true) => extract(pageAt(page.index), page, rect, snap),
    close: closeAll,
  };
}

/**
 * EDIT-CROP: the picture's lone card cut out upright, or undefined when the picture holds no card,
 * several, or one that already fills it. Only the first page of a PDF is looked at, and only a
 * picture that declares its density (a scan): without it, card sizes cannot be told apart.
 */
export async function cropToLoneCard(file: File): Promise<ExtractedCard | undefined> {
  const source = await openScanSource([file]);
  try {
    if (source.pageCount === 0) return undefined;
    const page = await source.analyze(0);
    if (page.scale !== 'known') return undefined;
    const rect = loneCardToCrop(page.cards, { ...page, pxPerMM: page.overviewPxPerMM });
    return rect && (await source.extract(page, rect));
  } finally {
    await source.close();
  }
}

// ---- output ----

export type CardFileFormat = 'png' | 'jpeg' | 'pdf';

export interface CardSide {
  readonly card: ExtractedCard;
  /** Extra clockwise quarter turns chosen by the user. */
  readonly turns: number;
}

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const quarter = (turns: number) => ((turns % 4) + 4) % 4;

/** The master turned by whole quarter turns (exact pixel moves), encoded as `type`. */
async function turnedAs(side: CardSide, type: 'image/png' | 'image/jpeg'): Promise<Blob> {
  const q = quarter(side.turns);
  const bitmap = await createImageBitmap(side.card.png);
  const swap = q % 2 === 1;
  const canvas = createCanvas(
    swap ? bitmap.height : bitmap.width,
    swap ? bitmap.width : bitmap.height,
  );
  try {
    const ctx = context2d(canvas);
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((q * Math.PI) / 2);
    ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
    return await encode(canvas, type, type === 'image/jpeg' ? JPEG_QUALITY : undefined);
  } finally {
    bitmap.close();
    release(canvas);
  }
}

/** Upright PNG of one side with its print resolution written in. Lossless. */
export async function cardPng(side: CardSide): Promise<Blob> {
  const png = quarter(side.turns) === 0 ? side.card.png : await turnedAs(side, 'image/png');
  const bytes = setPngDpi(await bytesOf(png), side.card.dpi);
  return new Blob([bytes.slice().buffer], { type: 'image/png' });
}

async function cardJpeg(side: CardSide): Promise<Blob> {
  const bytes = setJpegDpi(await bytesOf(await turnedAs(side, 'image/jpeg')), side.card.dpi);
  return new Blob([bytes.slice().buffer], { type: 'image/jpeg' });
}

/** One page per side at the card's physical size, the lossless PNG embedded untouched. */
async function cardPdf(sides: readonly CardSide[]): Promise<Blob> {
  const doc = await PDFDocument.create();
  for (const side of sides) {
    const image = await doc.embedPng(await bytesOf(await cardPng(side)));
    const swap = quarter(side.turns) % 2 === 1;
    const w = ((swap ? side.card.heightMM : side.card.widthMM) / MM_PER_INCH) * 72;
    const h = ((swap ? side.card.widthMM : side.card.heightMM) / MM_PER_INCH) * 72;
    doc.addPage([w, h]).drawImage(image, { x: 0, y: 0, width: w, height: h });
  }
  const bytes = await doc.save();
  return new Blob([bytes.slice().buffer], { type: 'application/pdf' });
}

/**
 * Files for one card: a PDF holds both sides; images are one file per side
 * (`name-<side>`, or just `name` for a single side).
 */
export async function cardFiles(
  sides: readonly CardSide[],
  format: CardFileFormat,
  baseName: string,
  sideNames: readonly [string, string],
): Promise<ExportFile[]> {
  if (format === 'pdf') return [{ blob: await cardPdf(sides), fileName: `${baseName}.pdf` }];
  const ext = format === 'png' ? 'png' : 'jpg';
  const files: ExportFile[] = [];
  for (const [i, side] of sides.entries()) {
    const blob = format === 'png' ? await cardPng(side) : await cardJpeg(side);
    const suffix = sides.length > 1 ? `-${sideNames[i] ?? String(i + 1)}` : '';
    files.push({ blob, fileName: `${baseName}${suffix}.${ext}` });
  }
  return files;
}

// ---- PDFs where the app expects photos ----

/** Rows and columns sampled to tell a photographic page from flat art. */
const CONTENT_SAMPLE_SIDE = 256;
const PHOTO_JPEG_QUALITY = 0.95;

function sampleRgba(canvas: AnyCanvas): Uint8ClampedArray {
  const ctx = context2d(canvas);
  const rows = Math.min(canvas.height, CONTENT_SAMPLE_SIDE);
  const cols = Math.min(canvas.width, CONTENT_SAMPLE_SIDE);
  const out = new Uint8ClampedArray(rows * cols * 4);
  for (let r = 0; r < rows; r += 1) {
    const y = Math.floor(((r + 0.5) * canvas.height) / rows);
    const row = ctx.getImageData(0, y, canvas.width, 1).data;
    for (let c = 0; c < cols; c += 1) {
      const x = Math.floor(((c + 0.5) * canvas.width) / cols);
      out.set(row.subarray(x * 4, x * 4 + 4), (r * cols + c) * 4);
    }
  }
  return out;
}

/**
 * Every page of a PDF as an image at the page's native resolution (vector pages at 600 dpi), for
 * pickers that take card photos, with that dpi written in: lossless PNG for flat art, JPEG q 0.95
 * for scanned or photographic pages (IMP-2). At most `maxPages` pages.
 */
export async function pdfPagesAsImages(
  file: File,
  maxPages: number,
): Promise<{ files: File[]; truncated: boolean }> {
  const slot: DecodeSlot = {};
  const { pages, close } = await pdfPages(file, slot);
  const stem = file.name.replace(/\.pdf$/i, '') || 'page';
  const out: File[] = [];
  try {
    for (const [i, page] of pages.slice(0, maxPages).entries()) {
      const areaIn2 = (page.widthMM / MM_PER_INCH) * (page.heightMM / MM_PER_INCH);
      const dpi = Math.min(page.nativeDpi, MAX_SCAN_DPI, Math.sqrt(CANVAS_PIXEL_BUDGET / areaIn2));
      const rendered = await page.render(fullRegion(page, dpi), dpi);
      const { bytes, jpeg } = await onWhite(rendered, async (canvas) => {
        const photo = isPhotographic(sampleRgba(canvas));
        const blob = photo
          ? await encode(canvas, 'image/jpeg', PHOTO_JPEG_QUALITY)
          : await encode(canvas, 'image/png');
        const raw = await bytesOf(blob);
        return { bytes: photo ? setJpegDpi(raw, dpi) : setPngDpi(raw, dpi), jpeg: photo };
      });
      out.push(
        new File([bytes.slice().buffer], `${stem}-${String(i + 1)}.${jpeg ? 'jpg' : 'png'}`, {
          type: jpeg ? 'image/jpeg' : 'image/png',
        }),
      );
    }
  } finally {
    releaseSlot(slot);
    await close();
  }
  return { files: out, truncated: pages.length > maxPages };
}
