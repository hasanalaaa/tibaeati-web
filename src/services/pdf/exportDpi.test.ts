// @vitest-environment node
import { buildLayout } from '@/domain/layout/engine';
import { defaultProjectSettings, type ProjectSettings } from '@/domain/models/projectSettings';
import { DomainError } from '@/domain/errors';
import { card, makeProject } from '@/domain/testFixtures';
import { exportProjectPdf } from './export';
import { solidPng } from './testPdf';
import type * as ConstantsModule from '@/domain/constants';

type Constants = typeof ConstantsModule;

/** N2: a card PDF at up to 1200 dpi, chosen by the user, never finer than the artwork itself. */

const mocks = vi.hoisted(() => ({
  calls: [] as { dpi: number; lossless: boolean | undefined }[],
  /** Pixels each rendered slot reports (the blob itself stays tiny). */
  pixels: { width: 4, height: 4 },
}));

vi.mock('@/domain/constants', async (original) => ({
  ...(await original<Constants>()),
  // Ten 1200 dpi ID-1 cards decoded (10 × 4044 × 2550 × 4 B ≈ 412 MB) go over; tiny ones do not.
  PDF_IMAGE_BYTE_BUDGET: 100 * 1024 * 1024,
}));

vi.mock('../image/render', () => ({
  renderImageContent: (request: { dpi: number; lossless?: boolean }) => {
    mocks.calls.push({ dpi: request.dpi, lossless: request.lossless });
    return Promise.resolve({
      blob: new Blob([solidPng([255, 0, 0])]),
      pixelWidth: mocks.pixels.width,
      pixelHeight: mocks.pixels.height,
      dpi: request.dpi,
      reduced: false,
    });
  },
  textToPng: () => Promise.reject(new Error('not used')),
}));

/** A PNG header that probes as `width` × `height`; the content is never decoded (render is mocked). */
function pngOfSize(width: number, height: number): Blob {
  const bytes = solidPng([255, 0, 0], 1, 1);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return new Blob([bytes]);
}

const files = new Map<string, Blob>([
  // ID-1 (85.6 × 53.98 mm) scanned at 1200 dpi, 600 dpi and 300 dpi.
  ['at1200.png', pngOfSize(4044, 2550)],
  ['at600.png', pngOfSize(2022, 1275)],
  ['at300.png', pngOfSize(1011, 638)],
  ['at900.png', pngOfSize(3033, 1913)],
]);
// `name#i` loads `name`: distinct names keep the writer from reusing one embedded image.
const deps = {
  loadBlob: (name: string) => Promise.resolve(files.get(name.replace(/#\d+$/, ''))),
};

async function exportedDpis(exportDPI: number, front: string, count = 1): Promise<number[]> {
  mocks.calls.length = 0;
  const settings: ProjectSettings = { ...defaultProjectSettings(), exportDPI };
  const cards = Array.from({ length: count }, (_, i) =>
    card('unified', i, count > 1 ? `${front}#${i}` : front, null),
  );
  const project = makeProject('unifiedOnly', cards, settings, 'DPI fixture');
  await exportProjectPdf(project, buildLayout(project), deps);
  return mocks.calls.map((c) => Math.round(c.dpi));
}

beforeEach(() => {
  mocks.pixels = { width: 4, height: 4 };
});

describe('N2 PDF export dpi', () => {
  it('renders 1200 dpi artwork at 1200 when the user picks 1200', async () => {
    // 1.9.3 clamped every request to 600.
    expect(await exportedDpis(1200, 'at1200.png')).toEqual([1200]);
  });

  it('never renders finer than the artwork above 600', async () => {
    expect(await exportedDpis(1200, 'at900.png')).toEqual([900]);
    expect(await exportedDpis(1200, 'at600.png')).toEqual([600]);
    // Below 600 of its own, artwork still gets the 600 it got in 1.9.3, never less.
    expect(await exportedDpis(1200, 'at300.png')).toEqual([600]);
  });

  it('keeps 600 and below exactly as asked', async () => {
    expect(await exportedDpis(600, 'at300.png')).toEqual([600]);
    expect(await exportedDpis(300, 'at1200.png')).toEqual([300]);
    expect(await exportedDpis(150, 'at300.png')).toEqual([150]);
  });

  it('stops with a clear error, not a crash, when a 1200 dpi file grows too large', async () => {
    // QA-P3: the guard counts decoded pixels, not the small encoded file the first version saw.
    mocks.pixels = { width: 4044, height: 2550 };
    await expect(exportedDpis(1200, 'at1200.png', 10)).rejects.toEqual(
      new DomainError({ code: 'exportTooLarge' }),
    );
    // The same project at 600 is not limited: nothing about 1.9.3 exports changes.
    expect(await exportedDpis(600, 'at1200.png', 10)).toHaveLength(10);
  });

  it('QA-P3: artwork rendered above 600 is written as JPEG, at or below 600 PNG stays PNG', async () => {
    await exportedDpis(1200, 'at1200.png');
    expect(mocks.calls.map((c) => c.lossless)).toEqual([false]);
    await exportedDpis(1200, 'at600.png');
    expect(mocks.calls.map((c) => c.lossless)).toEqual([true]);
    await exportedDpis(600, 'at1200.png');
    expect(mocks.calls.map((c) => c.lossless)).toEqual([true]);
  });
});
