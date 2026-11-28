/** 8-bit luma raster, row 0 = top. */
export interface LumaGrid {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** For each destination index, the source indices it covers and their area weights (sum 1). */
function boxWeights(src: number, dst: number): readonly (readonly [number, number])[][] {
  const ratio = src / dst;
  return Array.from({ length: dst }, (_, d) => {
    const a = d * ratio;
    const b = (d + 1) * ratio;
    const taps: [number, number][] = [];
    for (let s = Math.floor(a); s < Math.min(src, Math.ceil(b)); s += 1) {
      const w = Math.min(b, s + 1) - Math.max(a, s);
      if (w > 0) taps.push([s, w / ratio]);
    }
    return taps;
  });
}

/**
 * ScanAnalysisService / CalibrationSolver luma grid: longest side at most `maxSide`
 * (`tw = max(1, round(w·scale))`), Rec.601 luma. Downscaling is an explicit area average (D10), not
 * canvas smoothing, so every browser produces the same numbers.
 */
export function lumaGrid(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  maxSide: number,
): LumaGrid {
  const longest = Math.max(width, height);
  const scale = longest > maxSide ? maxSide / longest : 1;
  const tw = Math.max(1, Math.round(width * scale));
  const th = Math.max(1, Math.round(height * scale));
  const cols = boxWeights(width, tw);
  const rows = boxWeights(height, th);
  // Horizontal pass on full-resolution luma, then vertical.
  const across = new Float32Array(tw * height);
  const line = new Float32Array(width);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      line[x] = 0.299 * (rgba[i] ?? 0) + 0.587 * (rgba[i + 1] ?? 0) + 0.114 * (rgba[i + 2] ?? 0);
    }
    for (let tx = 0; tx < tw; tx += 1) {
      let sum = 0;
      for (const [s, w] of cols[tx] ?? []) sum += (line[s] ?? 0) * w;
      across[y * tw + tx] = sum;
    }
  }
  const data = new Uint8Array(tw * th);
  for (let ty = 0; ty < th; ty += 1) {
    const taps = rows[ty] ?? [];
    for (let tx = 0; tx < tw; tx += 1) {
      let sum = 0;
      for (const [s, w] of taps) sum += (across[s * tw + tx] ?? 0) * w;
      data[ty * tw + tx] = Math.min(255, Math.max(0, Math.round(sum)));
    }
  }
  return { width: tw, height: th, data };
}
