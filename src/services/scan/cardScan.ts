import { PDFDocument } from 'pdf-lib';
import { DomainError } from '@/domain/errors';
import {
  matchStandardSize,
  rectCorners,
  type DetectedCard,
  type RotatedRect,
} from '@/domain/scan/cards';
import { setJpegDpi, setPngDpi } from '@/lib/dpi';
import { context2d, createCanvas, encode, release } from '@/services/image/canvasOps';
import { CANVAS_PIXEL_BUDGET, findCards, probeImage } from '@/services/image';
import { openPdf, validatePdf } from '@/services/pdf';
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
const MAX_DPI = 1200;
/** Below this the rotation is noise from detection; a pure crop keeps pixels bit-exact. */
const STRAIGHT_RADIANS = (0.1 * Math.PI) / 180;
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

/** One scanned page, whatever file it came from. Regions are in whole pixels at `dpi`. */
interface PageSource {
  readonly widthMM: number;
  readonly heightMM: number;
  readonly nativeDpi: number;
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
}

export interface ExtractedCard {
  /** Upright, deskewed, lossless master. */
  readonly png: Blob;
  readonly dpi: number;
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

async function pdfPages(file: File): Promise<{ pages: PageSource[]; close: () => Promise<void> }> {
  await validatePdf(file);
  const [dpis, { doc, destroy }] = await Promise.all([pdfNativeDpi(file), openPdf(file)]);
  const pages: PageSource[] = [];
  for (let i = 0; i < doc.numPages; i += 1) {
    const page = await doc.getPage(i + 1);
    const base = page.getViewport({ scale: 1 });
    const native = dpis[i] ?? 0;
    pages.push({
      widthMM: (base.width / 72) * MM_PER_INCH,
      heightMM: (base.height / 72) * MM_PER_INCH,
      nativeDpi: native > 0 ? native : VECTOR_DPI,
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
          await page.render({ canvas, viewport }).promise;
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
  return { pages, close: () => destroy() };
}

/**
 * ponytail: a loose image carries no reliable physical size, so its short side is taken as the
 * short side of A4 (what a flatbed scans). Read JFIF/pHYs density if scans from odd glass sizes
 * come out mis-measured.
 */
async function imagePage(file: File): Promise<PageSource> {
  const probe = await probeImage(file).catch(() => undefined);
  let width = probe?.width ?? 0;
  let height = probe?.height ?? 0;
  if (!width || !height) {
    const bitmap = await createImageBitmap(file).catch(() => {
      throw new DomainError({ code: 'imageDecodingFailed' });
    });
    ({ width, height } = bitmap);
    bitmap.close();
  }
  const nativeDpi = Math.min(width, height) / (210 / MM_PER_INCH);
  return {
    widthMM: (width / nativeDpi) * MM_PER_INCH,
    heightMM: (height / nativeDpi) * MM_PER_INCH,
    nativeDpi,
    async render(region, dpi) {
      const k = nativeDpi / dpi;
      const options: ImageBitmapOptions = { imageOrientation: 'from-image' };
      if (Math.abs(k - 1) > 1e-6) {
        options.resizeWidth = region.width;
        options.resizeHeight = region.height;
        options.resizeQuality = 'high';
      }
      try {
        const bitmap = await createImageBitmap(
          file,
          Math.round(region.x * k),
          Math.round(region.y * k),
          Math.max(1, Math.round(region.width * k)),
          Math.max(1, Math.round(region.height * k)),
          options,
        );
        return {
          image: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          dispose: () => {
            bitmap.close();
          },
        };
      } catch {
        throw new DomainError({ code: 'imageDecodingFailed' });
      }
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
  const corners = rectCorners(mm);
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  const margin = 0.5;
  const x0 = Math.max(0, Math.min(...xs) - margin);
  const y0 = Math.max(0, Math.min(...ys) - margin);
  const x1 = Math.min(source.widthMM, Math.max(...xs) + margin);
  const y1 = Math.min(source.heightMM, Math.max(...ys) + margin);
  const regionIn2 = ((x1 - x0) / MM_PER_INCH) * ((y1 - y0) / MM_PER_INCH);
  const dpi = Math.min(source.nativeDpi, MAX_DPI, Math.sqrt(CANVAS_PIXEL_BUDGET / regionIn2));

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
    ctx.fillRect(0, 0, width, height);
    if (mm.angle === 0) {
      // Whole-pixel offset: a straight copy, no resampling.
      ctx.drawImage(rendered.image, Math.round(width / 2 - cx), Math.round(height / 2 - cy));
    } else {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.translate(width / 2, height / 2);
      ctx.rotate(-mm.angle);
      ctx.drawImage(rendered.image, -cx, -cy);
    }
    return {
      png: await encode(canvas, 'image/png'),
      dpi,
      widthMM: (width / dpi) * MM_PER_INCH,
      heightMM: (height / dpi) * MM_PER_INCH,
    };
  } finally {
    rendered.dispose();
    release(canvas);
  }
}

/** PDFs (every page) and images (one page each), in the order picked. */
export async function openScanSource(files: readonly File[]): Promise<ScanSource> {
  const pages: PageSource[] = [];
  const closers: (() => Promise<void>)[] = [];
  const closeAll = async () => {
    await Promise.all(closers.map((close) => close()));
  };
  try {
    for (const file of files) {
      if (isPdfFile(file)) {
        const pdf = await pdfPages(file);
        closers.push(pdf.close);
        pages.push(...pdf.pages);
      } else if (file.type.startsWith('image/')) {
        pages.push(await imagePage(file));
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

/**
 * Every page of a PDF as a lossless PNG at the page's native resolution (vector pages at
 * 600 dpi), for pickers that take card photos. At most `maxPages` pages.
 */
export async function pdfPagesAsImages(file: File, maxPages: number): Promise<File[]> {
  const { pages, close } = await pdfPages(file);
  const stem = file.name.replace(/\.pdf$/i, '') || 'page';
  const out: File[] = [];
  try {
    for (const [i, page] of pages.slice(0, maxPages).entries()) {
      const areaIn2 = (page.widthMM / MM_PER_INCH) * (page.heightMM / MM_PER_INCH);
      const dpi = Math.min(page.nativeDpi, MAX_DPI, Math.sqrt(CANVAS_PIXEL_BUDGET / areaIn2));
      const rendered = await page.render(fullRegion(page, dpi), dpi);
      const png = await onWhite(rendered, async (canvas) =>
        setPngDpi(await bytesOf(await encode(canvas, 'image/png')), dpi),
      );
      out.push(
        new File([png.slice().buffer], `${stem}-${String(i + 1)}.png`, { type: 'image/png' }),
      );
    }
  } finally {
    await close();
  }
  return out;
}
