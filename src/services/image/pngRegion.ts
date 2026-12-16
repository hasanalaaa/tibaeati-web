import { Unzlib } from 'fflate';

/**
 * SCAN-RES: reads part of a PNG straight from the file, one scanline at a time, so a card cut from
 * an A4 1200 dpi scan (about 139 MP, 531 MiB as one RGBA bitmap) never needs the whole page in
 * memory. Memory is the output plus two scanlines; the file is read in slices.
 *
 * Only what a browser would show the same way is read: non-interlaced PNGs with no colour profile
 * (no iCCP or cHRM, gamma absent or sRGB) and no eXIf block (orientation). For anything else `readPngInfo` says `regionReadable:
 * false` and the caller keeps the browser decoder, so colours never silently differ.
 */

export interface PngInfo {
  readonly width: number;
  readonly height: number;
  readonly bitDepth: number;
  readonly colorType: number;
  readonly interlaced: boolean;
  /** RGB triplets of a palette image. */
  readonly palette?: Uint8Array | undefined;
  /** tRNS chunk as stored. */
  readonly transparency?: Uint8Array | undefined;
  /** Colour data a browser would apply (ICC profile, chromaticities, non-sRGB gamma). */
  readonly colorManaged: boolean;
  /** True when `decodePngRegion` reproduces what a browser shows. */
  readonly regionReadable: boolean;
}

export interface PngRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface DecodedRegion {
  readonly rgba: Uint8ClampedArray<ArrayBuffer>;
  readonly width: number;
  readonly height: number;
  /** Scanlines inflated to produce it (the reading stops after the last one needed). */
  readonly rowsRead: number;
  /** Async reads of the file it took. */
  readonly fileReads?: number;
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Bytes read from the file at a time. */
const SLICE = 1 << 20;
/** Compressed bytes inflated per step: at most ~16 MiB out even for a blank page (~1000:1). */
const INFLATE_STEP = 16 * 1024;
/** sRGB gamma as gAMA stores it (1 / 2.2 × 100 000), with rounding slack. */
const SRGB_GAMMA = 45455;

const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const VALID_DEPTHS: Readonly<Record<number, readonly number[]>> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};

const bytes = async (blob: Blob, start: number, end: number) =>
  new Uint8Array(await blob.slice(start, end).arrayBuffer());

const u32 = (b: Uint8Array, at: number) =>
  ((b[at] ?? 0) * 0x1000000 +
    ((b[at + 1] ?? 0) << 16) +
    ((b[at + 2] ?? 0) << 8) +
    (b[at + 3] ?? 0)) >>>
  0;

const typeOf = (b: Uint8Array, at: number) =>
  String.fromCharCode(b[at] ?? 0, b[at + 1] ?? 0, b[at + 2] ?? 0, b[at + 3] ?? 0);

interface Chunk {
  readonly type: string;
  readonly start: number;
  readonly length: number;
}

/** Bytes the reader fetches from the file at once. */
const WINDOW = 4 << 20;

/**
 * Sequential reads through one window of the file. Encoders split image data into many small
 * chunks (libpng: 8 KiB each, so thousands per page); one async file read per chunk made a page
 * take minutes in a browser. The window turns them into one read per few MiB.
 */
class FileReader {
  private start = 0;
  private buf = new Uint8Array(0);
  /** File reads made (for tests). */
  reads = 0;

  constructor(private readonly blob: Blob) {}

  get size(): number {
    return this.blob.size;
  }

  async read(at: number, length: number): Promise<Uint8Array> {
    const end = at + length;
    if (at < this.start || end > this.start + this.buf.length) {
      this.buf = await bytes(this.blob, at, Math.min(this.blob.size, Math.max(end, at + WINDOW)));
      this.start = at;
      this.reads += 1;
    }
    return this.buf.subarray(at - this.start, end - this.start);
  }
}

/** Chunk headers in file order, without reading the data (IDAT can be hundreds of MiB). */
async function* chunks(file: FileReader): AsyncGenerator<Chunk> {
  let at = 8;
  while (at + 8 <= file.size) {
    const head = await file.read(at, 8);
    const length = u32(head, 0);
    const type = typeOf(head, 4);
    if (at + 12 + length > file.size) return;
    yield { type, start: at + 8, length };
    if (type === 'IEND') return;
    at += 12 + length;
  }
}

/** Header facts, read before the first IDAT. Undefined when the blob is not a usable PNG. */
export async function readPngInfo(blob: Blob): Promise<PngInfo | undefined> {
  const file = new FileReader(blob);
  const sig = await file.read(0, 8);
  if (!SIGNATURE.every((v, i) => sig[i] === v)) return undefined;
  let header: Uint8Array | undefined;
  let palette: Uint8Array | undefined;
  let transparency: Uint8Array | undefined;
  let colorManaged = false;
  let srgb = false;
  let orientationTag = false;
  for await (const chunk of chunks(file)) {
    if (chunk.type === 'IDAT' || chunk.type === 'IEND') break;
    const read = async () => (await file.read(chunk.start, chunk.length)).slice();
    if (chunk.type === 'IHDR') header = await read();
    else if (chunk.type === 'PLTE') palette = await read();
    else if (chunk.type === 'tRNS') transparency = await read();
    else if (chunk.type === 'sRGB') srgb = true;
    else if (chunk.type === 'iCCP' || chunk.type === 'cHRM') colorManaged = true;
    // An EXIF block may carry an orientation the browser applies; leave those to it.
    else if (chunk.type === 'eXIf') orientationTag = true;
    else if (chunk.type === 'gAMA') {
      const gamma = u32(await read(), 0);
      if (Math.abs(gamma - SRGB_GAMMA) > 2) colorManaged = true;
    }
  }
  if (!header || header.length < 13) return undefined;
  const width = u32(header, 0);
  const height = u32(header, 4);
  const bitDepth = header[8] ?? 0;
  const colorType = header[9] ?? 0;
  const interlaced = header[12] === 1;
  if (srgb) colorManaged = false;
  const valid =
    width > 0 &&
    height > 0 &&
    (VALID_DEPTHS[colorType] ?? []).includes(bitDepth) &&
    (colorType !== 3 || palette !== undefined);
  return {
    width,
    height,
    bitDepth,
    colorType,
    interlaced,
    palette,
    transparency,
    colorManaged,
    regionReadable: valid && !interlaced && !colorManaged && !orientationTag,
  };
}

/** Reverses one scanline's filter in place. `prev` is the unfiltered line above (zeros on top). */
export function unfilter(filter: number, line: Uint8Array, prev: Uint8Array, bpp: number): void {
  const n = line.length;
  switch (filter) {
    case 0:
      return;
    case 1:
      for (let i = bpp; i < n; i += 1) line[i] = ((line[i] ?? 0) + (line[i - bpp] ?? 0)) & 0xff;
      return;
    case 2:
      for (let i = 0; i < n; i += 1) line[i] = ((line[i] ?? 0) + (prev[i] ?? 0)) & 0xff;
      return;
    case 3:
      for (let i = 0; i < n; i += 1) {
        const left = i >= bpp ? (line[i - bpp] ?? 0) : 0;
        line[i] = ((line[i] ?? 0) + ((left + (prev[i] ?? 0)) >> 1)) & 0xff;
      }
      return;
    case 4:
      for (let i = 0; i < n; i += 1) {
        const a = i >= bpp ? (line[i - bpp] ?? 0) : 0;
        const b = prev[i] ?? 0;
        const c = i >= bpp ? (prev[i - bpp] ?? 0) : 0;
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        const pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        line[i] = ((line[i] ?? 0) + pred) & 0xff;
      }
      return;
    default:
      throw new Error(`bad PNG filter ${String(filter)}`);
  }
}

/** Adds one RGBA sample to the accumulator at `o`. */
function add(out: Uint32Array, o: number, r: number, g: number, b: number, a: number): void {
  out[o] = (out[o] ?? 0) + r;
  out[o + 1] = (out[o + 1] ?? 0) + g;
  out[o + 2] = (out[o + 2] ?? 0) + b;
  out[o + 3] = (out[o + 3] ?? 0) + a;
}

/** Writes pixel `x` of an unfiltered line as 8-bit RGBA into `out` at `o`. */
function pixelReader(
  info: PngInfo,
): (line: Uint8Array, x: number, out: Uint32Array, o: number) => void {
  const { bitDepth, colorType, palette, transparency } = info;
  const wide = bitDepth === 16;
  const step = wide ? 2 : 1;
  const sample = (line: Uint8Array, index: number) => line[index * step] ?? 0;
  const full = (line: Uint8Array, index: number) =>
    wide ? ((line[index * 2] ?? 0) << 8) | (line[index * 2 + 1] ?? 0) : (line[index] ?? 0);
  const tr = transparency;
  const key = (i: number) => (tr ? ((tr[i * 2] ?? 0) << 8) | (tr[i * 2 + 1] ?? 0) : -1);
  if (colorType === 0 || colorType === 3) {
    const max = (1 << bitDepth) - 1;
    const perByte = bitDepth < 8 ? 8 / bitDepth : 0;
    const raw = (line: Uint8Array, x: number) => {
      if (!perByte) return colorType === 0 ? full(line, x) : (line[x] ?? 0);
      const byte = line[Math.floor(x / perByte)] ?? 0;
      const shift = 8 - bitDepth * ((x % perByte) + 1);
      return (byte >> shift) & max;
    };
    if (colorType === 3) {
      const pal = palette ?? new Uint8Array();
      return (line, x, out, o) => {
        const v = raw(line, x);
        add(
          out,
          o,
          pal[v * 3] ?? 0,
          pal[v * 3 + 1] ?? 0,
          pal[v * 3 + 2] ?? 0,
          tr && v < tr.length ? (tr[v] ?? 255) : 255,
        );
      };
    }
    const gray = key(0);
    return (line, x, out, o) => {
      const v = raw(line, x);
      const g = bitDepth === 16 ? v >> 8 : bitDepth < 8 ? Math.round((v * 255) / max) : v;
      add(out, o, g, g, g, v === gray ? 0 : 255);
    };
  }
  if (colorType === 2) {
    const [kr, kg, kb] = [key(0), key(1), key(2)];
    return (line, x, out, o) => {
      const i = x * 3;
      const transparent =
        tr !== undefined &&
        full(line, i) === kr &&
        full(line, i + 1) === kg &&
        full(line, i + 2) === kb;
      add(out, o, sample(line, i), sample(line, i + 1), sample(line, i + 2), transparent ? 0 : 255);
    };
  }
  if (colorType === 4) {
    return (line, x, out, o) => {
      const g = sample(line, x * 2);
      add(out, o, g, g, g, sample(line, x * 2 + 1));
    };
  }
  return (line, x, out, o) => {
    const i = x * 4;
    add(out, o, sample(line, i), sample(line, i + 1), sample(line, i + 2), sample(line, i + 3));
  };
}

/**
 * The pixels of `rect` (in source pixels), averaged over `step` × `step` blocks (`step` 1 is an
 * exact copy). The result is `floor(rect.width / step)` × `floor(rect.height / step)` RGBA.
 * Reading stops after the last scanline the rect needs. `signal` aborts between slices.
 */
export async function decodePngRegion(
  blob: Blob,
  info: PngInfo,
  rect: PngRect,
  { step = 1, signal }: { step?: number; signal?: AbortSignal } = {},
): Promise<DecodedRegion> {
  if (!info.regionReadable) throw new Error('PNG not readable by region');
  const s = Math.max(1, Math.floor(step));
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(info.width, Math.floor(rect.x + rect.width));
  const y1 = Math.min(info.height, Math.floor(rect.y + rect.height));
  const outW = Math.max(0, Math.floor((x1 - x0) / s));
  const outH = Math.max(0, Math.floor((y1 - y0) / s));
  const rgba = new Uint8ClampedArray(outW * outH * 4);
  if (outW === 0 || outH === 0) return { rgba, width: outW, height: outH, rowsRead: 0 };
  const lastRow = y0 + outH * s; // exclusive

  const channels = CHANNELS[info.colorType] ?? 1;
  const bitsPerPixel = channels * info.bitDepth;
  const bpp = Math.max(1, bitsPerPixel >> 3);
  const stride = Math.ceil((info.width * bitsPerPixel) / 8);
  const read = pixelReader(info);
  const area = s * s;

  let line = new Uint8Array(stride);
  let prev = new Uint8Array(stride);
  let filter = -1;
  let filled = 0;
  let y = 0;
  // Set from the inflater callback; an object so the loop below re-reads it.
  const state = { done: false };
  const finished = () => state.done;
  const acc = new Uint32Array(outW * 4);

  const finishRow = () => {
    unfilter(filter, line, prev, bpp);
    if (y >= y0 && y < lastRow) {
      for (let ox = 0; ox < outW; ox += 1) {
        for (let k = 0; k < s; k += 1) read(line, x0 + ox * s + k, acc, ox * 4);
      }
      if ((y - y0 + 1) % s === 0) {
        const row = (y - y0 + 1) / s - 1;
        const base = row * outW * 4;
        for (let i = 0; i < acc.length; i += 1) rgba[base + i] = Math.round((acc[i] ?? 0) / area);
        acc.fill(0);
      }
    }
    [prev, line] = [line, prev];
    filter = -1;
    filled = 0;
    y += 1;
    if (y >= lastRow) state.done = true;
  };

  const inflater = new Unzlib((data) => {
    let i = 0;
    while (i < data.length && !state.done) {
      if (filter < 0) {
        filter = data[i] ?? 0;
        i += 1;
        if (stride === 0) finishRow();
        continue;
      }
      const take = Math.min(stride - filled, data.length - i);
      line.set(data.subarray(i, i + take), filled);
      filled += take;
      i += take;
      if (filled === stride) finishRow();
    }
  });

  const file = new FileReader(blob);
  for await (const chunk of chunks(file)) {
    if (finished() || chunk.type === 'IEND') break;
    if (chunk.type !== 'IDAT') continue;
    for (let at = 0; at < chunk.length && !finished(); at += SLICE) {
      if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
      const end = Math.min(chunk.length, at + SLICE);
      const slice = await file.read(chunk.start + at, end - at);
      // fflate inflates a whole push at once; small pushes keep a blank page's burst small.
      for (let i = 0; i < slice.length && !finished(); i += INFLATE_STEP) {
        inflater.push(slice.subarray(i, Math.min(slice.length, i + INFLATE_STEP)));
      }
    }
  }
  if (!finished()) throw new Error('PNG ended before the requested rows');
  return { rgba, width: outW, height: outH, rowsRead: y, fileReads: file.reads };
}
