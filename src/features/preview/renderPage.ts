import { flattenOps } from '@/domain/calibration/sheetPrimitives';
import type { GeneratedLayout } from '@/domain/layout/types';
import type { PrintProject } from '@/domain/models/printProject';
import { renderRaster } from '@/services/image';
import { cardPageOps } from '@/services/pdf';
import type { PreviewPageInfo } from './pageSequence';

export interface RenderPageOptions {
  readonly dpi: number;
  /** PNG for pixel comparisons (difference mode), JPEG for thumbnails. */
  readonly format: 'image/png' | 'image/jpeg';
  /**
   * `project`: the guides the project has switched on (safe area, crop and registration marks)
   * are baked in, like the Swift preview. `none`: bare artwork, so the inspector can toggle
   * guides as an overlay.
   */
  readonly guides: 'project' | 'none';
  readonly signal?: AbortSignal;
}

export type RenderPage = (
  page: PreviewPageInfo,
  options: RenderPageOptions,
) => Promise<ImageBitmap>;

/**
 * Rasterises one page from the same DrawOp list the exporters use. `renderRaster` queues jobs, so
 * only one page is decoded and drawn at a time however many components ask.
 */
export function createPageRenderer(
  project: PrintProject,
  layout: GeneratedLayout,
  loadBlob: (fileName: string) => Promise<Blob | undefined>,
): RenderPage {
  const bare: PrintProject = {
    ...project,
    settings: {
      ...project.settings,
      showCropMarks: false,
      showRegistrationMarks: false,
      showSafeAreaInPreview: false,
    },
  };
  return async (page, { dpi, format, guides, signal }) => {
    signal?.throwIfAborted();
    const source = guides === 'project' ? project : bare;
    const ops = cardPageOps(page.slots, source, layout.pageSize, true);
    const sources: Record<string, Blob> = {};
    for (const op of flattenOps(ops)) {
      if (op.kind !== 'image' || op.source in sources) continue;
      const blob = await loadBlob(op.source);
      if (!blob) throw new Error(`missing image ${op.source}`);
      sources[op.source] = blob;
    }
    signal?.throwIfAborted();
    const result = await renderRaster(
      {
        widthPt: layout.pageSize.width,
        heightPt: layout.pageSize.height,
        dpi,
        ops,
        sources,
        format,
        ...(format === 'image/jpeg' ? { quality: 0.92 } : {}),
      },
      signal ? { signal } : {},
    );
    signal?.throwIfAborted();
    return createImageBitmap(result.blob);
  };
}
