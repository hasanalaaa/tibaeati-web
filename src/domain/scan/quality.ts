import type { LumaGrid } from './luma';

/** a best … d worst. */
export type ScanQualityGrade = 'a' | 'b' | 'c' | 'd';
export type ScanSuggestion = 'sharpen' | 'exposure';

export interface ScanQualityReport {
  readonly sharpnessScore: number;
  readonly exposureScore: number;
  readonly edgeCoverage: number;
  readonly overallGrade: ScanQualityGrade;
}

/** Luma grid size used for grading (ScanAnalysisService). */
export const QUALITY_MAX_SIDE = 320;

const round3 = (x: number): number => Math.round(x * 1000) / 1000;

/**
 * ScanAnalysisService.analyze on a luma grid. "Sharpness" is the global luma variance / 900 —
 * Swift's doc comment says Laplacian but the code (and its tests) use plain variance.
 */
export function analyzeQuality(grid: LumaGrid): ScanQualityReport {
  const { width: tw, height: th, data } = grid;
  const n = data.length;
  let total = 0;
  for (const v of data) total += v;
  const mean = n === 0 ? 0.5 : total / n / 255;

  let sharpness = 0;
  if (n > 0) {
    const rm = Math.round(total / n);
    let sq = 0;
    for (const v of data) sq += (v - rm) * (v - rm);
    sharpness = Math.min(1, sq / n / 900);
  }

  const exposure =
    mean >= 0.35 && mean <= 0.72
      ? 1
      : mean < 0.35
        ? Math.max(0, mean / 0.35)
        : Math.max(0, 1 - (mean - 0.72) / 0.28);

  let edges = 0;
  if (tw > 8 && th > 8) {
    let samples = 0;
    let transitions = 0;
    for (let y = 1; y < th; y += 3) {
      for (let x = 1; x < tw; x += 3) {
        const c = data[y * tw + x] ?? 0;
        samples += 1;
        if (
          Math.abs(c - (data[y * tw + x - 1] ?? 0)) > 24 ||
          Math.abs(c - (data[(y - 1) * tw + x] ?? 0)) > 24
        ) {
          transitions += 1;
        }
      }
    }
    edges = Math.min(1, (transitions / samples) * 4);
  }

  const combined = 0.62 * sharpness + 0.26 * exposure + 0.12 * edges;
  const overallGrade: ScanQualityGrade =
    combined < 0.18 ? 'd' : combined < 0.34 ? 'c' : combined < 0.55 ? 'b' : 'a';
  return {
    sharpnessScore: round3(sharpness),
    exposureScore: round3(exposure),
    edgeCoverage: round3(edges),
    overallGrade,
  };
}

/** Grades c and d raise the non-blocking `image-quality` preflight warning. */
export const warrantsPreflightWarning = (report: ScanQualityReport): boolean =>
  report.overallGrade === 'c' || report.overallGrade === 'd';

/**
 * Tips for the enhancement sheet. Swift also flagged exposure > 0.95, i.e. every perfectly exposed
 * image (score 1); D16 keeps the tip for clearly out-of-range exposure only, mirroring sharpness.
 */
export function suggestionIDs(report: ScanQualityReport): ScanSuggestion[] {
  const ids: ScanSuggestion[] = [];
  if (report.sharpnessScore < 0.45) ids.push('sharpen');
  if (report.exposureScore < 0.45) ids.push('exposure');
  return ids;
}
