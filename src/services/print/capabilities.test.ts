import {
  chooseSaveStrategy,
  choosePrintStrategy,
  detectCapabilities,
  type NavigatorLike,
} from './capabilities';

const file = new File([new Uint8Array([1])], 'a.pdf', { type: 'application/pdf' });
const share = (): Promise<void> => Promise.resolve();

const desktop: NavigatorLike = {};
const desktopWithShare: NavigatorLike = { canShare: () => true, share };
const touch = { maxTouchPoints: 5 };
const iosTab: NavigatorLike = { ...touch, standalone: false, canShare: () => true, share };
const iosApp: NavigatorLike = { ...touch, standalone: true, canShare: () => true, share };
const iosAppNoFileShare: NavigatorLike = {
  ...touch,
  standalone: true,
  canShare: () => false,
  share,
};
/** Mac Safari defines navigator.standalone too, but has no touch screen. */
const macSafari: NavigatorLike = {
  standalone: false,
  maxTouchPoints: 0,
  canShare: () => true,
  share,
};

describe('detectCapabilities', () => {
  it('reads iOS from navigator.standalone, not from the user agent', () => {
    expect(detectCapabilities(desktop)).toMatchObject({ iosFamily: false, iosStandalone: false });
    expect(detectCapabilities(iosTab)).toMatchObject({ iosFamily: true, iosStandalone: false });
    expect(detectCapabilities(iosApp)).toMatchObject({ iosFamily: true, iosStandalone: true });
    expect(detectCapabilities(macSafari)).toMatchObject({ iosFamily: false, iosStandalone: false });
    expect(choosePrintStrategy(detectCapabilities(macSafari), file)).toBe('iframe');
  });

  it('cannot share files without both canShare and share', () => {
    expect(detectCapabilities(desktop).canShareFiles([file])).toBe(false);
    expect(detectCapabilities({ canShare: () => true }).canShareFiles([file])).toBe(false);
    expect(detectCapabilities(desktopWithShare).canShareFiles([file])).toBe(true);
  });

  it('treats a throwing canShare as unsupported', () => {
    const nav: NavigatorLike = {
      share,
      canShare: () => {
        throw new TypeError('bad');
      },
    };
    expect(detectCapabilities(nav).canShareFiles([file])).toBe(false);
  });
});

describe('chooseSaveStrategy', () => {
  it('downloads on desktop and in iOS Safari tabs', () => {
    expect(chooseSaveStrategy(detectCapabilities(desktopWithShare), [file])).toBe('download');
    expect(chooseSaveStrategy(detectCapabilities(iosTab), [file])).toBe('download');
  });

  it('shares from the iOS home-screen app, or opens the file when it cannot share', () => {
    expect(chooseSaveStrategy(detectCapabilities(iosApp), [file])).toBe('share');
    expect(chooseSaveStrategy(detectCapabilities(iosAppNoFileShare), [file])).toBe('open');
  });
});

describe('choosePrintStrategy', () => {
  it('uses the hidden iframe wherever the browser is not iOS WebKit', () => {
    expect(choosePrintStrategy(detectCapabilities(desktop), file)).toBe('iframe');
    expect(choosePrintStrategy(detectCapabilities(desktopWithShare), file)).toBe('iframe');
  });

  it('uses the share sheet on iOS, falling back to opening the PDF', () => {
    expect(choosePrintStrategy(detectCapabilities(iosTab), file)).toBe('share');
    expect(choosePrintStrategy(detectCapabilities(iosApp), file)).toBe('share');
    expect(choosePrintStrategy(detectCapabilities(iosAppNoFileShare), file)).toBe('open');
  });
});
