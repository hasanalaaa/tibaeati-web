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
 * Bounded: at most `MAX_TOKENS` tokens and `MAX_DEPTH` nested Forms per page; anything this reader
 * does not understand throws, and the caller falls back to the old estimate.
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
const MAX_TOKENS = 2_000_000;
const MAX_DEPTH = 8;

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
function* tokens(bytes: Uint8Array): Generator<Token> {
  let i = 0;
  const n = bytes.length;
  let count = 0;
  while (i < n) {
    if ((count += 1) > MAX_TOKENS) throw new Error('content stream too long');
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
      yield {
        kind: 'name',
        value: raw.replace(/#([0-9a-fA-F]{2})/g, (_, h: string) =>
          String.fromCharCode(parseInt(h, 16)),
        ),
      };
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

function contentBytes(context: PDFContext, contents: unknown): Uint8Array[] {
  const resolved =
    contents instanceof PDFArray || contents instanceof PDFRawStream
      ? contents
      : context.lookup(contents as never);
  if (resolved instanceof PDFRawStream) return [decodePDFRawStream(resolved).decode()];
  if (resolved instanceof PDFArray) {
    return resolved.asArray().flatMap((item) => {
      const s = context.lookup(item);
      return s instanceof PDFRawStream ? [decodePDFRawStream(s).decode()] : [];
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
): void {
  if (depth > MAX_DEPTH) throw new Error('Forms nested too deep');
  const xobjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
  const stack: Matrix[] = [];
  let ctm = base;
  let operands: Token[] = [];
  for (const bytes of streams) {
    for (const token of tokens(bytes)) {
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
            const formResources =
              obj.dict.lookupMaybe(PDFName.of('Resources'), PDFDict) ?? resources;
            walk(
              context,
              [decodePDFRawStream(obj).decode()],
              formResources,
              multiply(matrixOf(obj.dict), ctm),
              depth + 1,
              out,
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
  const streams = contentBytes(context, pageNode.get(PDFName.of('Contents')));
  walk(context, streams, pageNode.Resources(), IDENTITY, 0, out);
  return out;
}

/**
 * The page's scan density: the image covering the most of the page, at its lower axis density
 * (never more than it really has). 0 when no image is drawn.
 */
export function scanDpiOf(images: readonly PlacedImage[]): number {
  let best: PlacedImage | undefined;
  for (const image of images) if (!best || image.areaPt > best.areaPt) best = image;
  return best ? Math.min(best.dpiX, best.dpiY) : 0;
}
