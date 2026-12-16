import { buildLayout } from '@/domain/layout/engine';
import { defaultProjectSettings } from '@/domain/models/projectSettings';
import { cards, makeProject } from '@/domain/testFixtures';
import type { RasterJob } from './canvasOps';
import { CANVAS_PIXEL_BUDGET } from './budget';
import { exportPagesPng } from './exportPages';

const jobs = vi.hoisted(() => [] as RasterJob[]);
const encoded = vi.hoisted((): { blob: Blob } => ({ blob: new Blob(['png']) }));
vi.mock('./render', () => ({
  renderRaster: (job: RasterJob) => {
    jobs.push(job);
    return Promise.resolve({
      blob: encoded.blob,
      pixelWidth: 1,
      pixelHeight: 1,
      dpi: job.dpi,
      reduced: false,
    });
  },
}));

const deps = { loadBlob: () => Promise.resolve(new Blob(['image'])) };

beforeEach(() => {
  jobs.length = 0;
  encoded.blob = new Blob(['png']);
});

describe('exportPagesPng (canvas mocked: the drawing itself is browser-only)', () => {
  it('renders front then back per sheet at the requested dpi when it fits', async () => {
    const project = makeProject('unifiedOnly', cards(12, 'unified'));
    const layout = buildLayout(project);
    const result = await exportPagesPng(project, layout, deps, 300);
    expect(result.pages).toHaveLength(4);
    expect(result.dpi).toBe(300);
    expect(result.warning).toBeUndefined();
    expect(jobs.map((j) => j.ops.filter((o) => o.kind === 'image').length)).toEqual([8, 8, 4, 4]);
    expect(Object.keys(jobs[0]?.sources ?? {})).toEqual(['f.jpg']);
  });

  it('lowers the dpi with a warning instead of exceeding the canvas budget', async () => {
    const project = makeProject('unifiedOnly', cards(1, 'unified'), defaultProjectSettings());
    const layout = buildLayout(project);
    const result = await exportPagesPng(project, layout, deps, 600);
    expect(result.dpi).toBeLessThan(600);
    const px =
      ((layout.pageSize.width * result.dpi) / 72) * ((layout.pageSize.height * result.dpi) / 72);
    expect(px).toBeLessThanOrEqual(CANVAS_PIXEL_BUDGET);
    expect(result.warning?.key).toBe('export.dpiReduced');
    expect(result.warning?.params.requested).toBe(600);
  });

  it('OUT-DPI: each page image carries its real density', async () => {
    // A minimal PNG: signature + IHDR (1 × 1) + IEND; enough for the pHYs writer.
    const png = Uint8Array.from(
      atob(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      ),
      (c) => c.charCodeAt(0),
    );
    encoded.blob = new Blob([png], { type: 'image/png' });
    const project = makeProject('unifiedOnly', cards(1, 'unified'));
    const result = await exportPagesPng(project, buildLayout(project), deps, 300);
    const bytes = new Uint8Array(await (result.pages[0] ?? new Blob()).arrayBuffer());
    const at = [...bytes.keys()].find(
      (i) => String.fromCharCode(...bytes.subarray(i, i + 4)) === 'pHYs',
    );
    expect(at).toBeDefined();
    const ppm = new DataView(bytes.buffer).getUint32((at ?? 0) + 4);
    expect(Math.round(ppm * 0.0254)).toBe(300);
  });
});
