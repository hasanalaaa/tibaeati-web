/** CIColorControls + CIUnsharpMask settings of ScanAnalysisService.enhancedImage. */
export const ENHANCE_SATURATION = 1.06;
export const ENHANCE_CONTRAST = 1.14;
export const UNSHARP_INTENSITY = 0.32;
export const UNSHARP_SIGMA = 2;

const toLinear = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

const LUT_SIZE = 4096;
const toSrgb = Uint8Array.from({ length: LUT_SIZE + 1 }, (_, i) => {
  const c = i / LUT_SIZE;
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.round(s * 255);
});
const encode = (v: number): number =>
  toSrgb[Math.round(Math.min(1, Math.max(0, v)) * LUT_SIZE)] ?? 0;

function gaussianKernel(sigma: number): Float32Array {
  const radius = Math.ceil(sigma * 3);
  const k = Float32Array.from({ length: 2 * radius + 1 }, (_, i) =>
    Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)),
  );
  const sum = k.reduce((a, b) => a + b, 0);
  return k.map((v) => v / sum);
}

/**
 * The enhancement filter in linear-light sRGB like CoreImage: saturation 1.06 and contrast 1.14
 * around 0.5, then unsharp mask `in + 0.32·(in − blur_σ2(in))` (edge-clamped separable Gaussian).
 * Writes the result into `rgba` in place; alpha is untouched. Output differs slightly from CI,
 * whose exact kernels are private. Memory: 16 bytes per pixel on top of the RGBA buffer.
 */
export function enhanceRgba(rgba: Uint8ClampedArray, width: number, height: number): void {
  const n = width * height;
  // Colour-controlled linear planes; values may leave [0, 1] (CI clamps only on output).
  const planes = [new Float32Array(n), new Float32Array(n), new Float32Array(n)] as const;
  for (let p = 0; p < n; p += 1) {
    const i = p * 4;
    const r = toLinear[rgba[i] ?? 0] ?? 0;
    const g = toLinear[rgba[i + 1] ?? 0] ?? 0;
    const b = toLinear[rgba[i + 2] ?? 0] ?? 0;
    const luma = 0.2125 * r + 0.7154 * g + 0.0721 * b;
    planes[0][p] = (luma + ENHANCE_SATURATION * (r - luma) - 0.5) * ENHANCE_CONTRAST + 0.5;
    planes[1][p] = (luma + ENHANCE_SATURATION * (g - luma) - 0.5) * ENHANCE_CONTRAST + 0.5;
    planes[2][p] = (luma + ENHANCE_SATURATION * (b - luma) - 0.5) * ENHANCE_CONTRAST + 0.5;
  }
  const kernel = gaussianKernel(UNSHARP_SIGMA);
  const radius = (kernel.length - 1) / 2;
  const across = new Float32Array(n);
  planes.forEach((plane, channel) => {
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        let sum = 0;
        for (let k = -radius; k <= radius; k += 1) {
          const sx = Math.min(width - 1, Math.max(0, x + k));
          sum += (plane[row + sx] ?? 0) * (kernel[k + radius] ?? 0);
        }
        across[row + x] = sum;
      }
    }
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let blur = 0;
        for (let k = -radius; k <= radius; k += 1) {
          const sy = Math.min(height - 1, Math.max(0, y + k));
          blur += (across[sy * width + x] ?? 0) * (kernel[k + radius] ?? 0);
        }
        const p = y * width + x;
        const v = plane[p] ?? 0;
        rgba[p * 4 + channel] = encode(v + UNSHARP_INTENSITY * (v - blur));
      }
    }
  });
}
