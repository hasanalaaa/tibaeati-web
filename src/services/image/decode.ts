import { DomainError } from '@/domain/errors';
import { MAX_DECODE_PIXELS, fitScale } from './budget';

export interface ProbedImage {
  readonly format: 'jpeg' | 'png' | 'webp' | 'gif' | 'heif';
  /** Display size, after the EXIF orientation is applied. */
  readonly width: number;
  readonly height: number;
  /** EXIF orientation 1...8 (1 when absent). */
  readonly orientation: number;
  /** Declared print density (PNG pHYs in metres, JPEG JFIF in inches or cm), when present. */
  readonly dpi?: number;
}

/** Bytes read from the front of a file for probing; covers EXIF blocks and large APP segments. */
const PROBE_BYTES = 512 * 1024;

function exifOrientation(view: DataView, start: number, length: number): number {
  // "Exif\0\0" then a TIFF header.
  if (length < 14 || view.getUint32(start) !== 0x45786966) return 1;
  const tiff = start + 6;
  const little = view.getUint16(tiff) === 0x4949;
  const u16 = (o: number): number => view.getUint16(o, little);
  const u32 = (o: number): number => view.getUint32(o, little);
  const ifd = tiff + u32(tiff + 4);
  if (ifd + 2 > view.byteLength) return 1;
  const entries = u16(ifd);
  for (let i = 0; i < entries; i += 1) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > view.byteLength) break;
    if (u16(entry) === 0x0112) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

const oriented = (
  format: ProbedImage['format'],
  w: number,
  h: number,
  orientation: number,
): ProbedImage | undefined =>
  w > 0 && h > 0
    ? orientation >= 5
      ? { format, width: h, height: w, orientation }
      : { format, width: w, height: h, orientation }
    : undefined;

const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'heim', 'heis', 'mif1', 'msf1', 'avif']);
const fourCC = (bytes: Uint8Array, at: number): string =>
  String.fromCharCode(bytes[at] ?? 0, bytes[at + 1] ?? 0, bytes[at + 2] ?? 0, bytes[at + 3] ?? 0);

/**
 * HEIF/HEIC (iPhone photos): the largest `ispe` property is the primary image (tiles and the
 * thumbnail are smaller); an `irot` with an odd quarter turn swaps width and height.
 * ponytail: scans for box tags instead of walking the item graph; walk iprp/ipma if a file with a
 * larger auxiliary image (depth map) ever shows up.
 */
function heifSize(bytes: Uint8Array, view: DataView): ProbedImage | undefined {
  if (bytes.byteLength < 16 || fourCC(bytes, 4) !== 'ftyp' || !HEIF_BRANDS.has(fourCC(bytes, 8))) {
    return undefined;
  }
  let width = 0;
  let height = 0;
  let quarterTurns = 0;
  for (let i = 4; i + 5 <= bytes.byteLength; i += 1) {
    const tag = fourCC(bytes, i);
    if (tag === 'ispe' && i + 16 <= bytes.byteLength) {
      const w = view.getUint32(i + 8);
      const h = view.getUint32(i + 12);
      if (w * h > width * height) {
        width = w;
        height = h;
      }
    } else if (tag === 'irot' && quarterTurns === 0) {
      quarterTurns = (bytes[i + 4] ?? 0) & 3;
    }
  }
  return oriented('heif', width, height, quarterTurns % 2 === 1 ? 6 : 1);
}

/**
 * Pixel size from the file header, without decoding. Undefined for unknown or truncated data.
 * Supports JPEG (with EXIF orientation), PNG, WebP, GIF and HEIF/HEIC.
 */
export function probeImageBytes(bytes: Uint8Array): ProbedImage | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = bytes.byteLength;
  const heif = heifSize(bytes, view);
  if (heif) return heif;
  if (n >= 24 && view.getUint32(0) === 0x89504e47 && view.getUint32(12) === 0x49484452) {
    const png = oriented('png', view.getUint32(16), view.getUint32(20), 1);
    // pHYs must come before the image data; unit 1 is pixels per metre.
    for (let at = 8; png && at + 12 <= n; at += 12 + view.getUint32(at)) {
      const type = fourCC(bytes, at + 4);
      if (type === 'IDAT') break;
      if (type === 'pHYs' && at + 17 <= n && bytes[at + 16] === 1) {
        const ppm = view.getUint32(at + 8);
        if (ppm > 0 && ppm === view.getUint32(at + 12)) return { ...png, dpi: ppm * 0.0254 };
      }
    }
    return png;
  }
  if (n >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return oriented('gif', view.getUint16(6, true), view.getUint16(8, true), 1);
  }
  if (n >= 30 && view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57454250) {
    const chunk = view.getUint32(12);
    if (chunk === 0x56503820 /* "VP8 " */) {
      return oriented(
        'webp',
        view.getUint16(26, true) & 0x3fff,
        view.getUint16(28, true) & 0x3fff,
        1,
      );
    }
    if (chunk === 0x5650384c /* "VP8L" */) {
      const b = view.getUint32(21, true);
      return oriented('webp', (b & 0x3fff) + 1, ((b >>> 14) & 0x3fff) + 1, 1);
    }
    if (chunk === 0x56503858 /* "VP8X" */) {
      const w = 1 + (view.getUint16(24, true) | (view.getUint8(26) << 16));
      const h = 1 + (view.getUint16(27, true) | (view.getUint8(29) << 16));
      return oriented('webp', w, h, 1);
    }
    return undefined;
  }
  if (n >= 4 && view.getUint16(0) === 0xffd8) {
    let orientation = 1;
    let dpi: number | undefined;
    let offset = 2;
    while (offset + 4 <= n) {
      if (bytes[offset] !== 0xff) return undefined;
      const marker = bytes[offset + 1] ?? 0;
      if (marker === 0xff) {
        offset += 1;
        continue;
      }
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        offset += 2;
        continue;
      }
      const length = view.getUint16(offset + 2);
      if (marker === 0xe1) orientation = exifOrientation(view, offset + 4, length - 2);
      // JFIF: units (1 = per inch, 2 = per cm), then equal X and Y densities.
      if (marker === 0xe0 && offset + 16 <= n && fourCC(bytes, offset + 4) === 'JFIF') {
        const unit = bytes[offset + 11];
        const x = view.getUint16(offset + 12);
        if (x > 0 && x === view.getUint16(offset + 14) && (unit === 1 || unit === 2))
          dpi = unit === 1 ? x : x * 2.54;
      }
      const isSOF =
        marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSOF && offset + 9 <= n) {
        const jpeg = oriented(
          'jpeg',
          view.getUint16(offset + 7),
          view.getUint16(offset + 5),
          orientation,
        );
        return jpeg && dpi !== undefined ? { ...jpeg, dpi } : jpeg;
      }
      if (marker === 0xda || marker === 0xd9) return undefined;
      offset += 2 + length;
    }
  }
  return undefined;
}

export async function probeImage(blob: Blob): Promise<ProbedImage | undefined> {
  const head = new Uint8Array(await blob.slice(0, PROBE_BYTES).arrayBuffer());
  const probed = probeImageBytes(head);
  if (probed || blob.size <= PROBE_BYTES || head[0] !== 0xff || head[1] !== 0xd8) return probed;
  // QA-S4: APP segments padded past the probe window hid a 20000 × 20000 frame, so the image was
  // decoded at full size (~1.6 GB). Walk the markers through the file to find the frame.
  return probeJpegFar(blob);
}

/** Marker headers read at most while walking a JPEG; real files have a few dozen. */
const MAX_JPEG_MARKERS = 4_096;

async function probeJpegFar(blob: Blob): Promise<ProbedImage | undefined> {
  const read = async (at: number, length: number) =>
    new Uint8Array(await blob.slice(at, at + length).arrayBuffer());
  let app1: Uint8Array | undefined;
  let offset = 2;
  for (let i = 0; i < MAX_JPEG_MARKERS && offset + 4 <= blob.size; i += 1) {
    const header = await read(offset, 4);
    if (header[0] !== 0xff) return undefined;
    const marker = header[1] ?? 0;
    if (marker === 0xff) {
      offset += 1; // fill byte
      continue;
    }
    const length = ((header[2] ?? 0) << 8) | (header[3] ?? 0);
    if (length < 2) return undefined;
    const segment = () => read(offset, 2 + length);
    if (marker === 0xe1 && app1 === undefined && length <= PROBE_BYTES) app1 = await segment();
    const isSOF =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSOF) {
      // SOI, the first APP1 (EXIF orientation) and the frame header: enough for the probe.
      const sof = await segment();
      const parts = [Uint8Array.of(0xff, 0xd8), ...(app1 ? [app1] : []), sof];
      const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      parts.reduce((at, p) => (bytes.set(p, at), at + p.length), 0);
      return probeImageBytes(bytes);
    }
    if (marker === 0xda || marker === 0xd9) return undefined; // image data before any frame
    offset += 2 + length;
  }
  return undefined;
}

/**
 * Decodes with the EXIF orientation applied (like UIImage). Very large images are decoded
 * downscaled; callers must use the returned bitmap's own width/height for placement maths.
 * The caller owns the bitmap and must `close()` it.
 */
export async function decodeImage(blob: Blob): Promise<ImageBitmap> {
  const probe = await probeImage(blob).catch(() => undefined);
  const options: ImageBitmapOptions = { imageOrientation: 'from-image' };
  const k = probe ? fitScale(probe.width, probe.height, MAX_DECODE_PIXELS) : 1;
  if (probe && k < 1) {
    // Width only: the browser keeps the aspect ratio, so the result can never be distorted.
    options.resizeWidth = Math.max(1, Math.floor(probe.width * k));
    options.resizeQuality = 'high';
  }
  try {
    return await createImageBitmap(blob, options);
  } catch {
    throw new DomainError({ code: 'imageDecodingFailed' });
  }
}
