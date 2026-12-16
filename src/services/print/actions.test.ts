import { detectCapabilities, type NavigatorLike } from './capabilities';
import { printPdf, saveFile, saveFiles, shareFile } from './actions';

const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'application/pdf' });

function nav(overrides: Partial<NavigatorLike> & { share?: NavigatorLike['share'] }) {
  return detectCapabilities({ canShare: () => true, maxTouchPoints: 5, ...overrides });
}

const abort = (name: string): Error => Object.assign(new Error(name), { name });

beforeEach(() => {
  vi.stubGlobal('navigator', {});
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('saveFile', () => {
  it('downloads through an anchor on desktop', async () => {
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    expect(await saveFile(blob, 'a.pdf', nav({}))).toBe('downloaded');
    expect(click).toHaveBeenCalledOnce();
  });

  it('shares from the iOS home-screen app', async () => {
    const share = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { share });
    expect(await saveFile(blob, 'a.pdf', nav({ standalone: true, share }))).toBe('shared');
    expect(share).toHaveBeenCalledOnce();
  });

  it('maps a dismissed or expired share sheet to an outcome', async () => {
    for (const [name, outcome] of [
      ['AbortError', 'cancelled'],
      ['NotAllowedError', 'needsGesture'],
    ] as const) {
      const share = vi.fn(() => Promise.reject(abort(name)));
      vi.stubGlobal('navigator', { share });
      expect(await saveFile(blob, 'a.pdf', nav({ standalone: true, share }))).toBe(outcome);
    }
  });

  it('rethrows an unexpected share failure', async () => {
    const share = vi.fn(() => Promise.reject(abort('DataError')));
    vi.stubGlobal('navigator', { share });
    await expect(saveFile(blob, 'a.pdf', nav({ standalone: true, share }))).rejects.toThrow();
  });

  it('opens the file when an iOS home-screen app cannot share files', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue({} as Window);
    const caps = detectCapabilities({ standalone: true, maxTouchPoints: 5 });
    expect(await saveFile(blob, 'a.pdf', caps)).toBe('opened');
    expect(open).toHaveBeenCalledWith('blob:x', '_blank');
  });

  it('reports a blocked pop-up as needing a gesture', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    expect(
      await saveFile(blob, 'a.pdf', detectCapabilities({ standalone: true, maxTouchPoints: 5 })),
    ).toBe('needsGesture');
  });
});

describe('saveFiles', () => {
  it('zips several pages for a desktop download', async () => {
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const png = new Blob([new Uint8Array([9])], { type: 'image/png' });
    const outcome = await saveFiles(
      [
        { blob: png, fileName: 'p-sheet01-front.png' },
        { blob: png, fileName: 'p-sheet01-back.png' },
      ],
      'P',
      nav({}),
    );
    expect(outcome).toBe('downloaded');
    expect(click).toHaveBeenCalledOnce();
  });
});

describe('shareFile', () => {
  it('is unsupported without file sharing', async () => {
    expect(await shareFile(blob, 'a.pdf', 'A', detectCapabilities({}))).toBe('unsupported');
  });

  it('shares when supported', async () => {
    const share = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { share });
    expect(await shareFile(blob, 'a.pdf', 'A', nav({ share }))).toBe('shared');
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ title: 'A' }));
  });
});

describe('printPdf', () => {
  it('uses the share sheet on iOS', async () => {
    const share = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { share });
    expect(await printPdf(blob, 'a.pdf', nav({ standalone: false, share }))).toBe('shared');
  });

  it('opens the PDF on iOS without file sharing', async () => {
    vi.spyOn(window, 'open').mockReturnValue({} as Window);
    expect(
      await printPdf(blob, 'a.pdf', detectCapabilities({ standalone: false, maxTouchPoints: 5 })),
    ).toBe('opened');
  });

  it('falls back to opening the PDF when the iframe never loads', async () => {
    vi.useFakeTimers();
    const open = vi.spyOn(window, 'open').mockReturnValue({} as Window);
    const pending = printPdf(blob, 'a.pdf', detectCapabilities({}));
    await vi.advanceTimersByTimeAsync(9_000);
    expect(await pending).toBe('opened');
    expect(open).toHaveBeenCalled();
    expect(document.querySelector('iframe')).toBeNull();
    vi.useRealTimers();
  });

  it('calls print() on the loaded iframe', async () => {
    const print = vi.fn();
    const pending = printPdf(blob, 'a.pdf', detectCapabilities({}));
    const frame = document.querySelector('iframe');
    expect(frame).not.toBeNull();
    Object.defineProperty(frame, 'contentWindow', {
      value: { print, focus: vi.fn(), addEventListener: vi.fn() },
    });
    frame?.dispatchEvent(new Event('load'));
    expect(await pending).toBe('dialog');
    expect(print).toHaveBeenCalledOnce();
    frame?.remove();
  });
});

it('preserves page names and bytes across ZIP chunk boundaries', async () => {
  const { unzipSync } = await import('fflate');
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  let zip: Blob | undefined;
  URL.createObjectURL = vi.fn((data: Blob | MediaSource) => {
    if (data instanceof Blob) zip = data;
    return 'blob:pages';
  });
  const bytes = new Uint8Array(1024 * 1024 + 7).fill(37);
  bytes[bytes.length - 1] = 99;
  await saveFiles(
    [
      { fileName: 'a.png', blob: new Blob([bytes]) },
      { fileName: 'b.png', blob: new Blob([new Uint8Array([42])]) },
    ],
    'test',
    nav({}),
  );
  if (!zip) throw new Error('missing ZIP');
  const pages = unzipSync(new Uint8Array(await zip.arrayBuffer()));
  expect(pages['a.png']?.length).toBe(bytes.length);
  expect(pages['a.png']?.at(-1)).toBe(99);
  expect(pages['b.png']).toEqual(new Uint8Array([42]));
});
