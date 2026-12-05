import type { ImageFacts } from '@/domain/preflight/preflight';
import type { PrintProject } from '@/domain/models/printProject';
import { projectImageFileNames } from '@/domain/models/printProject';
import { sha256Hex } from '@/lib/bytes';

/** Pixel size of an image blob, or undefined when it cannot be read. */
export type MeasureImage = (blob: Blob) => Promise<{ width: number; height: number } | undefined>;

/**
 * Preflight input: one entry per stored image the project references. A file that is missing from
 * storage, or whose bytes cannot be measured, is left out and so counts as unreadable.
 */
export async function buildImageFacts(
  project: PrintProject,
  loadBlob: (fileName: string) => Promise<Blob | undefined>,
  measure: MeasureImage,
): Promise<Map<string, ImageFacts>> {
  const facts = new Map<string, ImageFacts>();
  for (const fileName of new Set(projectImageFileNames(project))) {
    const blob = await loadBlob(fileName).catch(() => undefined);
    if (!blob) continue;
    const size = await measure(blob).catch(() => undefined);
    if (size && size.width > 0 && size.height > 0) {
      const digest = await sha256Hex(blob).catch(() => undefined);
      facts.set(fileName, {
        pixelWidth: size.width,
        pixelHeight: size.height,
        lowGrade: false,
        ...(digest ? { digest } : {}),
      });
    }
  }
  return facts;
}
