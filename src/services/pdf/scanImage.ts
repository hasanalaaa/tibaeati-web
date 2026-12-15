import { Unzlib, Zlib } from 'fflate';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  type PDFPage,
  PDFRawStream,
  PDFRef,
  type PDFObject,
} from 'pdf-lib';
import { placedImages } from './placedImages';

/**
 * SCAN-PDF: a scanned PDF whose page image is larger than pdf.js may decode (SEC-2 cap, 50 MP)
 * rendered as a blank white page: an A4 page scanned at 1200 dpi is about 139 MP. Such a page is
 * now taken out of the PDF as the image file it already is, so the scanned-file flow reads it like
 * a loose scan (a PNG region by region, a JPEG through the browser decoder) at the page's size.
 *
 * Only a page that plainly is one scan is taken: one image covering the page (same aspect), no
 * page rotation, no mask, no decode array, gray or RGB, JPEG or Flate data. Anything else is
 * refused with a reason instead of silently rendering white.
 */

export type ScanImageRefusal =
  'rotated' | 'notFullPage' | 'mask' | 'colorSpace' | 'encoding' | 'several';

export type OversizePage =
  | { readonly kind: 'image'; readonly file: File; readonly dpi: number }
  | { readonly kind: 'refused'; readonly reason: ScanImageRefusal; readonly pixels: number };

const n = (name: string) => PDFName.of(name);

function numberOf(dict: PDFDict, key: string): number | undefined {
  return dict.lookupMaybe(n(key), PDFNumber)?.asNumber();
}

/** Components of a colour space we pass through unchanged (gray 1, RGB 3), else undefined. */
function components(doc: PDFDocument, space: PDFObject | undefined): number | undefined {
  const resolved = space instanceof PDFRef ? doc.context.lookup(space) : space;
  if (resolved === n('DeviceGray') || resolved === n('CalGray')) return 1;
  if (resolved === n('DeviceRGB') || resolved === n('CalRGB')) return 3;
  if (resolved instanceof PDFArray && resolved.get(0) === n('ICCBased')) {
    // pdf.js draws ICC-based images by their component count too.
    const profile = resolved.lookup(1);
    const count = profile instanceof PDFRawStream ? numberOf(profile.dict, 'N') : undefined;
    return count === 1 || count === 3 ? count : undefined;
  }
  return undefined;
}

/** DecodeParms as a dict (a one-element array is the same), undefined when absent. */
function decodeParms(dict: PDFDict): PDFDict | undefined | 'invalid' {
  const raw = dict.lookup(n('DecodeParms'));
  if (raw === undefined) return undefined;
  if (raw instanceof PDFDict) return raw;
  if (raw instanceof PDFArray && raw.size() === 1) {
    const only = raw.lookup(0);
    return only instanceof PDFDict ? only : 'invalid';
  }
  return 'invalid';
}

const FILTER_NAMES = new Set(['FlateDecode', 'DCTDecode']);

function filterOf(dict: PDFDict): string | undefined {
  const filter = dict.get(n('Filter'));
  if (filter instanceof PDFName)
    return FILTER_NAMES.has(filter.decodeText()) ? filter.decodeText() : undefined;
  if (filter instanceof PDFArray && filter.size() === 1) {
    const only = filter.get(0);
    return only instanceof PDFName && FILTER_NAMES.has(only.decodeText())
      ? only.decodeText()
      : undefined;
  }
  return undefined;
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function pngChunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  let c = 0xffffffff;
  for (let i = 4; i < 8 + data.length; i += 1)
    c = (CRC[(c ^ (out[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  view.setUint32(8 + data.length, (c ^ 0xffffffff) >>> 0);
  return out;
}

/**
 * Flate image data as a PNG file. PNG predictors (10-15) are exactly PNG's own row filters, so the
 * data goes in untouched; unpredicted rows get a filter byte each, re-compressed row by row so the
 * page is never inflated whole.
 */
async function flateAsPng(
  data: Uint8Array,
  width: number,
  height: number,
  bits: number,
  colors: number,
  predicted: boolean,
  dpi: number,
): Promise<Uint8Array<ArrayBuffer>[]> {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr.set([bits, colors === 3 ? 2 : 0, 0, 0, 0], 8);
  const idat: Uint8Array<ArrayBuffer>[] = [];
  if (predicted) idat.push(pngChunk('IDAT', data));
  else {
    const stride = Math.ceil((width * colors * bits) / 8);
    const z = new Zlib({ level: 1 }, (chunk) => {
      idat.push(pngChunk('IDAT', chunk));
    });
    const row = new Uint8Array(stride + 1);
    let filled = 0;
    let rows = 0;
    const inflate = new Unzlib((chunk) => {
      let i = 0;
      while (i < chunk.length && rows < height) {
        const take = Math.min(stride - filled, chunk.length - i);
        row.set(chunk.subarray(i, i + take), 1 + filled);
        filled += take;
        i += take;
        if (filled === stride) {
          z.push(row.slice());
          filled = 0;
          rows += 1;
        }
      }
    });
    // Small slices: fflate inflates a whole push at once, and a white page compresses ~1000:1.
    for (let at = 0, n = 0; at < data.length; at += INFLATE_SLICE, n += 1) {
      // Every row is in: trailing data would only be inflated and dropped.
      if (rows >= height) break;
      inflate.push(
        data.subarray(at, Math.min(data.length, at + INFLATE_SLICE)),
        at + INFLATE_SLICE >= data.length,
      );
      // QA-REV-H: a 1200 dpi page is seconds of work; let the page paint and take taps meanwhile.
      if (n % YIELD_EVERY_SLICES === YIELD_EVERY_SLICES - 1) await yieldToBrowser();
    }
    z.push(new Uint8Array(0), true);
  }
  // pHYs (pixels per metre) right after IHDR, so the density travels in the file itself.
  const ppm = Math.round(dpi / 0.0254);
  const phys = new Uint8Array(9);
  const pv = new DataView(phys.buffer);
  pv.setUint32(0, ppm);
  pv.setUint32(4, ppm);
  phys[8] = 1;
  const signature: Uint8Array<ArrayBuffer> = Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ]);
  // QA-REV-H: handed to `new File` as parts; no joined copy of the whole page is ever made.
  return [
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('pHYs', phys),
    ...idat,
    pngChunk('IEND', new Uint8Array(0)),
  ];
}

/** Compressed slices between pauses: about 1 MiB of input. */
const YIELD_EVERY_SLICES = 64;
const yieldToBrowser = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

/** Compressed bytes inflated per step (at most ~16 MiB out, even for a blank page). */
const INFLATE_SLICE = 16 * 1024;

/** True unless the content stream shows the image drawn elsewhere than over the whole page. */
function fillsPage(doc: PDFDocument, page: PDFPage, w: number, h: number, pw: number, ph: number) {
  let placed;
  try {
    placed = placedImages(doc.context, page.node).filter(
      (p) => p.widthPx === w && p.heightPx === h,
    );
  } catch {
    return true; // unreadable stream: the aspect check above stands, as before
  }
  const [only] = placed;
  if (placed.length !== 1 || !only) return false;
  const [a, b, c, d, e, f] = only.matrix;
  // Measured from the page's own origin: a MediaBox need not start at 0,0.
  const box = page.getMediaBox();
  const near = (x: number, y: number, size: number) => Math.abs(x - y) <= size * ASPECT_TOLERANCE;
  // Upright, filling [0, pw] × [0, ph]: a = pw, d = ph, no skew, origin at the corner.
  return (
    near(a, pw, pw) &&
    near(d, ph, ph) &&
    near(b, 0, ph) &&
    near(c, 0, pw) &&
    near(e, box.x, pw) &&
    near(f, box.y, ph)
  );
}

/** Aspect ratios this close count as the same page (a scanner's rounding). */
const ASPECT_TOLERANCE = 0.01;

/**
 * Per page: undefined when no image on it exceeds `maxPixels` (pdf.js renders it as before),
 * otherwise the page's scan as an image file with its true density, or why it cannot be taken.
 */
export async function oversizeScanPages(
  pdf: Blob,
  maxPixels: number,
  stem = 'page',
): Promise<(OversizePage | undefined)[]> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(await pdf.arrayBuffer(), { updateMetadata: false });
  } catch {
    // QA-REV-M: pdf-lib cannot read it, but pdf.js may: leave every page to pdf.js, as before.
    return [];
  }
  let pages: PDFPage[];
  try {
    pages = doc.getPages();
  } catch {
    return [];
  }
  const out: (OversizePage | undefined)[] = [];
  for (const [index, page] of pages.entries()) {
    // QA-REV-H: one page at a time, with a pause between, instead of all pages in one block.
    if (index > 0) await yieldToBrowser();
    let images: SizedImage[] | undefined;
    try {
      images = pageImages(page);
    } catch {
      images = undefined;
    }
    // QA-REV-M: refuse only a page that really holds an image too big for pdf.js. A malformed
    // object elsewhere leaves the page to pdf.js instead of refusing the whole file.
    if (!images?.some((s) => s.width * s.height > maxPixels)) {
      out.push(undefined);
      continue;
    }
    try {
      out.push(await oversizePage(doc, page, images, index, maxPixels, stem));
    } catch {
      const first = images.find((s) => s.width * s.height > maxPixels);
      out.push({
        kind: 'refused',
        reason: 'encoding',
        pixels: (first?.width ?? 0) * (first?.height ?? 0),
      });
    }
  }
  return out;
}

interface SizedImage {
  readonly stream: PDFRawStream;
  readonly width: number;
  readonly height: number;
}

/** Image XObjects named in the page's own resources, with their pixel sizes. */
function pageImages(page: PDFPage): SizedImage[] {
  const xobjects = page.node.Resources()?.lookupMaybe(n('XObject'), PDFDict);
  const images: SizedImage[] = [];
  for (const [name] of xobjects?.entries() ?? []) {
    let stream: unknown;
    try {
      stream = xobjects?.lookup(name);
    } catch {
      continue; // a broken entry is not an image we can measure
    }
    if (stream instanceof PDFRawStream && stream.dict.get(n('Subtype')) === n('Image')) {
      images.push({
        stream,
        width: numberOf(stream.dict, 'Width') ?? 0,
        height: numberOf(stream.dict, 'Height') ?? 0,
      });
    }
  }
  return images;
}

async function oversizePage(
  doc: PDFDocument,
  page: PDFPage,
  images: readonly SizedImage[],
  index: number,
  maxPixels: number,
  stem: string,
): Promise<OversizePage | undefined> {
  const first = images.find((s) => s.width * s.height > maxPixels);
  if (!first) return undefined;
  const pixels = first.width * first.height;
  const refuse = (reason: ScanImageRefusal): OversizePage => ({
    kind: 'refused',
    reason,
    pixels,
  });
  if (images.length !== 1) return refuse('several');
  const rotate = page.getRotation().angle % 360;
  if (rotate !== 0) return refuse('rotated');
  const { width: pw, height: ph } = page.getSize();
  if (Math.abs(first.width / first.height / (pw / ph) - 1) > ASPECT_TOLERANCE) {
    return refuse('notFullPage');
  }
  // Where it is drawn, when the content stream can be read (C1): an A4-shaped image drawn at
  // half size is not the page, and its density would come out halved.
  if (!fillsPage(doc, page, first.width, first.height, pw, ph)) return refuse('notFullPage');
  const { dict } = first.stream;
  if (
    dict.get(n('SMask')) !== undefined ||
    dict.get(n('Mask')) !== undefined ||
    dict.get(n('ImageMask')) !== undefined ||
    dict.get(n('Decode')) !== undefined
  ) {
    return refuse('mask');
  }
  const colors = components(doc, dict.get(n('ColorSpace')));
  if (colors === undefined) return refuse('colorSpace');
  const filter = filterOf(dict);
  const bits = numberOf(dict, 'BitsPerComponent') ?? 8;
  const dpi = first.width / (pw / 72);
  const data = first.stream.getContents();
  const parms = decodeParms(dict);
  if (parms === 'invalid') return refuse('encoding');
  if (filter === 'DCTDecode') {
    // pdf.js honours ColorTransform 0 (RGB-coded); a browser JPEG decoder may not.
    if (parms && numberOf(parms, 'ColorTransform') === 0) return refuse('encoding');
    // The bytes go through untouched: a JFIF header added here would make an Adobe RGB-coded
    // JPEG decode as YCbCr. The density travels beside the file (`dpi`).
    // `new File` copies the bytes once; no extra slice first.
    const file = new File([data as Uint8Array<ArrayBuffer>], `${stem}-${String(index + 1)}.jpg`, {
      type: 'image/jpeg',
    });
    return { kind: 'image', file, dpi };
  }
  if (filter !== 'FlateDecode' || ![1, 2, 4, 8, 16].includes(bits)) return refuse('encoding');
  if (colors === 3 && bits < 8) return refuse('encoding');
  const predictor = parms ? (numberOf(parms, 'Predictor') ?? 1) : 1;
  if (predictor !== 1 && predictor < 10) return refuse('encoding');
  if (
    predictor >= 10 &&
    parms &&
    ((numberOf(parms, 'Colors') ?? 1) !== colors ||
      (numberOf(parms, 'BitsPerComponent') ?? 8) !== bits ||
      (numberOf(parms, 'Columns') ?? 1) !== first.width)
  ) {
    return refuse('encoding');
  }
  const parts = await flateAsPng(
    data,
    first.width,
    first.height,
    bits,
    colors,
    predictor >= 10,
    dpi,
  );
  const file = new File(parts, `${stem}-${String(index + 1)}.png`, { type: 'image/png' });
  return { kind: 'image', file, dpi };
}
