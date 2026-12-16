import { Unzlib } from 'fflate';
import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  decodePDFRawStream,
  type PDFContext,
} from 'pdf-lib';

/**
 * SCAN-PDF-DPI (plan C1): where each image is actually drawn on a page. The old estimate took the
 * largest image's pixels over the page's longest side, so an image covering half the page, a
 * rotated card or a scan inside a Form XObject came out wrong (half, a third, or 0). Here the
 * content stream is read for `q`/`Q`/`cm`/`Do` only, following Forms, and each image's density is
 * its pixels over the length it is drawn at, on each axis.
 *
 * Bounded per page, Forms included: `MAX_TOKENS` tokens, `MAX_FORM_DRAWS` Form draws and
 * `MAX_DEPTH` nesting levels; past any of them it throws, and the caller falls back to the old
 * estimate.
 */

type Matrix = readonly [number, number, number, number, number, number];

export interface PlacedImage {
  readonly widthPx: number;
  readonly heightPx: number;
  /** Device-space matrix mapping the unit square to where the image lands, in points. */
  readonly matrix: Matrix;
  /** Pixels per inch along the image's own x and y axes. */
  readonly dpiX: number;
  readonly dpiY: number;
  /** Area covered on the page, in square points. */
  readonly areaPt: number;
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
/** For the whole page, Forms included: a Form drawn many times is walked many times. */
const MAX_TOKENS = 2_000_000;
const MAX_FORM_DRAWS = 1_000;
const MAX_DEPTH = 8;
/**
 * QA-S1: decoded content bytes read for one page, Forms counted each time they are drawn. A
 * comment counts as one token, so a 17 KB file drawing a Form holding a 16 MB comment 1000 times
 * used to scan 16 GB (72 s frozen); a single huge Form could exhaust memory.
 */
const MAX_PAGE_BYTES = 32 * 1024 * 1024;

/** What is left to spend on one page. */
interface Budget {
  tokens: number;
  forms: number;
  bytes: number;
}

/** Compressed bytes inflated per step, so a stream past the budget stops early. */
const INFLATE_STEP = 64 * 1024;

/** A content stream's bytes, charged to `budget`; Flate data stops as soon as it would pass it. */
function decodeCharged(stream: PDFRawStream, budget: Budget): Uint8Array {
  const filter = stream.dict.get(PDFName.of('Filter'));
  const charge = (n: number) => {
    if ((budget.bytes -= n) < 0) throw new Error('content too large');
  };
  if (filter !== PDFName.of('FlateDecode') || stream.dict.get(PDFName.of('DecodeParms'))) {
    const bytes = decodePDFRawStream(stream).decode();
    charge(bytes.length);
    return bytes;
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  const inflate = new Unzlib((chunk) => {
    charge(chunk.length);
    total += chunk.length;
    parts.push(chunk);
  });
  const data = stream.getContents();
  for (let at = 0; at < data.length; at += INFLATE_STEP) {
    inflate.push(data.subarray(at, at + INFLATE_STEP), at + INFLATE_STEP >= data.length);
  }
  const out = new Uint8Array(total);
  parts.reduce((offset, part) => (out.set(part, offset), offset + part.length), 0);
  return out;
}

/** `m` applied after `inner` (PDF row-vector convention: inner × m). */
const multiply = (inner: Matrix, m: Matrix): Matrix => [
  inner[0] * m[0] + inner[1] * m[2],
  inner[0] * m[1] + inner[1] * m[3],
  inner[2] * m[0] + inner[3] * m[2],
  inner[2] * m[1] + inner[3] * m[3],
  inner[4] * m[0] + inner[5] * m[2] + m[4],
  inner[4] * m[1] + inner[5] * m[3] + m[5],
];

const isSpace = (b: number) =>
  b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09 || b === 0x0c || b === 0;
const isDelim = (b: number) =>
  b === 0x28 ||
  b === 0x29 ||
  b === 0x3c ||
  b === 0x3e ||
  b === 0x5b ||
  b === 0x5d ||
  b === 0x7b ||
  b === 0x7d ||
  b === 0x2f ||
  b === 0x25;

type Token =
  | { kind: 'num'; value: number }
  | { kind: 'name'; value: string }
  | { kind: 'op'; value: string }
  | { kind: 'other' };

/** Tokens of a content stream; strings, arrays and dicts come out as `other`. */
function* tokens(bytes: Uint8Array, budget: Budget): Generator<Token> {
  let i = 0;
  const n = bytes.length;
  while (i < n) {
    if ((budget.tokens -= 1) < 0) throw new Error('content stream too long');
    const b = bytes[i] ?? 0;
    if (isSpace(b)) {
      i += 1;
      continue;
    }
    if (b === 0x25) {
      // Comment to end of line.
      while (i < n && bytes[i] !== 0x0a && bytes[i] !== 0x0d) i += 1;
      continue;
    }
    if (b === 0x28) {
      // Literal string, with nesting and escapes.
      let depth = 0;
      for (; i < n; i += 1) {
        const c = bytes[i];
        if (c === 0x5c) i += 1;
        else if (c === 0x28) depth += 1;
        else if (c === 0x29 && (depth -= 1) === 0) break;
      }
      i += 1;
      yield { kind: 'other' };
      continue;
    }
    if (b === 0x3c && bytes[i + 1] === 0x3c) {
      i += 2;
      yield { kind: 'other' }; // dict start; its contents tokenise as ordinary operands
      continue;
    }
    if (b === 0x3e && bytes[i + 1] === 0x3e) {
      i += 2;
      yield { kind: 'other' };
      continue;
    }
    if (b === 0x3c) {
      while (i < n && bytes[i] !== 0x3e) i += 1;
      i += 1;
      yield { kind: 'other' };
      continue;
    }
    if (b === 0x5b || b === 0x5d || b === 0x7b || b === 0x7d) {
      i += 1;
      yield { kind: 'other' };
      continue;
    }
    if (b === 0x2f) {
      let j = i + 1;
      while (j < n && !isSpace(bytes[j] ?? 0) && !isDelim(bytes[j] ?? 0)) j += 1;
      const raw = String.fromCharCode(...bytes.subarray(i + 1, j));
      // As written: PDFName.of decodes #xx itself, the way the dict keys were parsed.
      yield { kind: 'name', value: raw };
      i = j;
      continue;
    }
    let j = i;
    while (j < n && !isSpace(bytes[j] ?? 0) && !isDelim(bytes[j] ?? 0)) j += 1;
    if (j === i) j += 1; // a stray delimiter (')' or '>')
    const word = String.fromCharCode(...bytes.subarray(i, j));
    i = j;
    const value = Number(word);
    if (word !== '' && Number.isFinite(value) && /^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) {
      yield { kind: 'num', value };
      continue;
    }
    if (word === 'ID') {
      // Inline image data: skip to the EI that follows whitespace.
      i += 1;
      while (
        i < n &&
        !(
          isSpace(bytes[i - 1] ?? 0) &&
          bytes[i] === 0x45 &&
          bytes[i + 1] === 0x49 &&
          (i + 2 >= n || isSpace(bytes[i + 2] ?? 0))
        )
      )
        i += 1;
      i += 2;
      yield { kind: 'op', value: 'EI' };
      continue;
    }
    yield { kind: 'op', value: word };
  }
}

function contentBytes(context: PDFContext, contents: unknown, budget: Budget): Uint8Array[] {
  const resolved =
    contents instanceof PDFArray || contents instanceof PDFRawStream
      ? contents
      : context.lookup(contents as never);
  if (resolved instanceof PDFRawStream) return [decodeCharged(resolved, budget)];
  if (resolved instanceof PDFArray) {
    return resolved.asArray().flatMap((item) => {
      const s = context.lookup(item);
      return s instanceof PDFRawStream ? [decodeCharged(s, budget)] : [];
    });
  }
  return [];
}

function matrixOf(dict: PDFDict): Matrix {
  const m = dict.lookupMaybe(PDFName.of('Matrix'), PDFArray);
  if (m?.size() !== 6) return IDENTITY;
  const v = m.asArray().map((x) => (x instanceof PDFNumber ? x.asNumber() : NaN));
  return v.every(Number.isFinite) ? (v as unknown as Matrix) : IDENTITY;
}

function walk(
  context: PDFContext,
  streams: readonly Uint8Array[],
  resources: PDFDict | undefined,
  base: Matrix,
  depth: number,
  out: PlacedImage[],
  budget: Budget,
): void {
  if (depth > MAX_DEPTH) throw new Error('Forms nested too deep');
  const xobjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
  const stack: Matrix[] = [];
  let ctm = base;
  let operands: Token[] = [];
  for (const bytes of streams) {
    for (const token of tokens(bytes, budget)) {
      if (token.kind !== 'op') {
        operands.push(token);
        continue;
      }
      const op = token.value;
      if (op === 'q') stack.push(ctm);
      else if (op === 'Q') ctm = stack.pop() ?? base;
      else if (op === 'cm') {
        const nums = operands.slice(-6).flatMap((t) => (t.kind === 'num' ? [t.value] : []));
        if (nums.length === 6) ctm = multiply(nums as unknown as Matrix, ctm);
      } else if (op === 'Do') {
        const name = operands.at(-1);
        const obj = name?.kind === 'name' ? xobjects?.lookup(PDFName.of(name.value)) : undefined;
        if (obj instanceof PDFRawStream) {
          const subtype = obj.dict.get(PDFName.of('Subtype'));
          if (subtype === PDFName.of('Image')) {
            const w = obj.dict.lookupMaybe(PDFName.of('Width'), PDFNumber)?.asNumber() ?? 0;
            const h = obj.dict.lookupMaybe(PDFName.of('Height'), PDFNumber)?.asNumber() ?? 0;
            const lenX = Math.hypot(ctm[0], ctm[1]);
            const lenY = Math.hypot(ctm[2], ctm[3]);
            const area = Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2]);
            if (w > 0 && h > 0 && lenX > 0 && lenY > 0) {
              out.push({
                widthPx: w,
                heightPx: h,
                matrix: ctm,
                dpiX: w / (lenX / 72),
                dpiY: h / (lenY / 72),
                areaPt: area,
              });
            }
          } else if (subtype === PDFName.of('Form')) {
            if ((budget.forms -= 1) < 0) throw new Error('too many Form draws');
            const formResources =
              obj.dict.lookupMaybe(PDFName.of('Resources'), PDFDict) ?? resources;
            walk(
              context,
              [decodeCharged(obj, budget)],
              formResources,
              multiply(matrixOf(obj.dict), ctm),
              depth + 1,
              out,
              budget,
            );
          }
        }
      }
      operands = [];
    }
  }
}

/** Every image drawn on the page, with where and how dense. Throws on what it cannot read. */
export function placedImages(
  context: PDFContext,
  pageNode: PDFDict & { Resources(): PDFDict | undefined },
): PlacedImage[] {
  const out: PlacedImage[] = [];
  const budget: Budget = { tokens: MAX_TOKENS, forms: MAX_FORM_DRAWS, bytes: MAX_PAGE_BYTES };
  const streams = contentBytes(context, pageNode.get(PDFName.of('Contents')), budget);
  walk(context, streams, pageNode.Resources(), IDENTITY, 0, out, budget);
  return out;
}

/** Images within this share of the largest drawn area count as covering the same page. */
const SAME_AREA = 0.95;

/**
 * The page's scan density: among the images covering (nearly) the most of the page, the densest
 * one, at its lower axis density (never more than it really has). Compact "MRC" scans draw a
 * low-resolution colour background and a full-resolution text mask over the same area; the mask
 * carries the detail. 0 when no image is drawn.
 */
export function scanDpiOf(images: readonly PlacedImage[]): number {
  const largest = Math.max(0, ...images.map((image) => image.areaPt));
  return Math.max(
    0,
    ...images
      .filter((image) => image.areaPt >= largest * SAME_AREA)
      .map((image) => Math.min(image.dpiX, image.dpiY)),
  );
}
