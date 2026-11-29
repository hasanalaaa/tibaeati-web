/**
 * SCAN-2 Stage A: the scanner lid as a smooth colour surface instead of one colour. A lamp that
 * lights one end of the glass more than the other leaves the far lid tens of levels darker; a
 * single background colour then turns that lid into "foreground" and merges it with the cards.
 *
 * Each channel is a low-order 2D polynomial fitted to lid samples by iteratively trimmed least
 * squares: start from samples close to the border colour, fit, keep samples within a few robust
 * sigmas of the fit, refit. What is left of the residual on the lid is its noise, which sets the
 * detection thresholds, so a grainy scan does not light up everywhere.
 */

/** Exponents (of u, of v) of each polynomial term. Degree 3: a radial lamp falloff fits well. */
const TERMS: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 0],
  [0, 1],
  [2, 0],
  [1, 1],
  [0, 2],
  [3, 0],
  [2, 1],
  [1, 2],
  [0, 3],
];
const ROUNDS = 5;
/** Residuals within this many robust sigmas count as lid in the next round. */
const KEEP_SIGMAS = 3;
/** Never trim tighter than this many levels: JPEG blocks alone wobble by a few. */
const MIN_KEEP = 6;
const MAD_TO_SIGMA = 1.4826;

export interface LidModel {
  /** Polynomial coefficients per channel (R, G, B), in TERMS order. */
  readonly coef: readonly [Float64Array, Float64Array, Float64Array];
  /** Robust noise of the lid: sigma of the largest channel residual, in levels. */
  readonly sigma: number;
  /** Pixel indices of the samples that ended up on the lid. */
  readonly lidSamples: readonly number[];
}

/** Solves the square system a·x = b (partial pivoting); a and b are consumed. Undefined when singular. */
export function solveLinear(a: number[][], b: number[]): number[] | undefined {
  const n = b.length;
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1)
      if (Math.abs(a[r]?.[col] ?? 0) > Math.abs(a[pivot]?.[col] ?? 0)) pivot = r;
    const rowP = a[pivot];
    const rowC = a[col];
    if (!rowP || !rowC || Math.abs(rowP[col] ?? 0) < 1e-12) return undefined;
    a[col] = rowP;
    a[pivot] = rowC;
    const bp = b[pivot] ?? 0;
    b[pivot] = b[col] ?? 0;
    b[col] = bp;
    for (let r = col + 1; r < n; r += 1) {
      const row = a[r] ?? [];
      const f = (row[col] ?? 0) / (rowP[col] ?? 1);
      if (f === 0) continue;
      for (let c = col; c < n; c += 1) row[c] = (row[c] ?? 0) - f * (rowP[c] ?? 0);
      b[r] = (b[r] ?? 0) - f * bp;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r -= 1) {
    const row = a[r] ?? [];
    let sum = b[r] ?? 0;
    for (let c = r + 1; c < n; c += 1) sum -= (row[c] ?? 0) * (x[c] ?? 0);
    x[r] = sum / (row[r] ?? 1);
  }
  return x;
}

function median(values: Float64Array, count: number): number {
  const sorted = values.slice(0, count).sort();
  return sorted[Math.floor(count / 2)] ?? 0;
}

/**
 * Fits the lid on a grid of samples `step` pixels apart. `seed` is the border colour; samples
 * within `seedTolerance` of it start as lid.
 */
export function fitLid(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  step: number,
  seed: readonly [number, number, number],
  seedTolerance: number,
): LidModel {
  const pixels: number[] = [];
  for (let y = Math.floor(step / 2); y < height; y += step)
    for (let x = Math.floor(step / 2); x < width; x += step) pixels.push(y * width + x);
  const n = pixels.length;
  const T = TERMS.length;
  const phi = new Float64Array(n * T);
  pixels.forEach((p, i) => {
    const x = p % width;
    const u = (2 * x) / width - 1;
    const v = (2 * ((p - x) / width)) / height - 1;
    TERMS.forEach(([pu, pv], k) => {
      phi[i * T + k] = u ** pu * v ** pv;
    });
  });
  const channel = (i: number, c: number) => rgba[(pixels[i] ?? 0) * 4 + c] ?? 0;

  let lid = new Uint8Array(n);
  let count = 0;
  for (let i = 0; i < n; i += 1) {
    const d = Math.max(
      Math.abs(channel(i, 0) - seed[0]),
      Math.abs(channel(i, 1) - seed[1]),
      Math.abs(channel(i, 2) - seed[2]),
    );
    if (d <= seedTolerance) {
      lid[i] = 1;
      count += 1;
    }
  }
  if (count < T * 4) {
    lid.fill(1);
    count = n;
  }

  const flat = (c: number) => {
    const out = new Float64Array(T);
    out[0] = seed[c] ?? 0;
    return out;
  };
  let coef: [Float64Array, Float64Array, Float64Array] = [flat(0), flat(1), flat(2)];
  const residual = new Float64Array(n);
  const scratch = new Float64Array(n);
  let sigma = 0;
  for (let round = 0; round < ROUNDS; round += 1) {
    const m = Array.from({ length: T }, () => new Array<number>(T).fill(0));
    const rhs = [0, 1, 2].map(() => new Array<number>(T).fill(0));
    for (let i = 0; i < n; i += 1) {
      if (!lid[i]) continue;
      for (let a = 0; a < T; a += 1) {
        const pa = phi[i * T + a] ?? 0;
        const mr = m[a] ?? [];
        for (let b = a; b < T; b += 1) mr[b] = (mr[b] ?? 0) + pa * (phi[i * T + b] ?? 0);
        for (let c = 0; c < 3; c += 1) {
          const r = rhs[c] ?? [];
          r[a] = (r[a] ?? 0) + pa * channel(i, c);
        }
      }
    }
    for (let a = 0; a < T; a += 1)
      for (let b = 0; b < a; b += 1) {
        const ma = m[a];
        if (ma) ma[b] = m[b]?.[a] ?? 0;
      }
    const solved = [0, 1, 2].map((c) =>
      solveLinear(
        m.map((r) => [...r]),
        [...(rhs[c] ?? [])],
      ),
    );
    const [s0, s1, s2] = solved;
    if (!s0 || !s1 || !s2) break;
    coef = [Float64Array.from(s0), Float64Array.from(s1), Float64Array.from(s2)];
    let kept = 0;
    for (let i = 0; i < n; i += 1) {
      let worst = 0;
      for (const [c, k] of coef.entries()) {
        let model = 0;
        for (let t = 0; t < T; t += 1) model += (k[t] ?? 0) * (phi[i * T + t] ?? 0);
        worst = Math.max(worst, Math.abs(channel(i, c) - model));
      }
      residual[i] = worst;
      if (lid[i]) scratch[kept++] = worst;
    }
    sigma = Math.max(1, MAD_TO_SIGMA * median(scratch, kept));
    const keep = Math.max(MIN_KEEP, KEEP_SIGMAS * sigma);
    const next = new Uint8Array(n);
    count = 0;
    for (let i = 0; i < n; i += 1)
      if ((residual[i] ?? Infinity) <= keep) {
        next[i] = 1;
        count += 1;
      }
    if (count < T * 4) break;
    lid = next;
  }
  return { coef, sigma, lidSamples: pixels.filter((_, i) => lid[i]) };
}

/** Expected lid colour along row `y`, written into `out` (one array per channel). */
export function lidRow(
  model: LidModel,
  y: number,
  width: number,
  height: number,
  out: readonly [Float32Array, Float32Array, Float32Array],
): void {
  const v = (2 * y) / height - 1;
  // Per row the surface is a cubic in u: collapse the v part once, then Horner per pixel.
  for (let c = 0; c < 3; c += 1) {
    const k = model.coef[c] ?? new Float64Array(TERMS.length);
    const byU = [0, 0, 0, 0];
    TERMS.forEach(([pu, pv], t) => {
      byU[pu] = (byU[pu] ?? 0) + (k[t] ?? 0) * v ** pv;
    });
    const [c0 = 0, c1 = 0, c2 = 0, c3 = 0] = byU;
    const dst = out[c as 0 | 1 | 2];
    for (let x = 0; x < width; x += 1) {
      const u = (2 * x) / width - 1;
      dst[x] = ((c3 * u + c2) * u + c1) * u + c0;
    }
  }
}
