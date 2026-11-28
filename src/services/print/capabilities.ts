/**
 * What this browser can do with a finished file. Detection looks at which APIs exist, never at the
 * user-agent string. One unavoidable exception to "ask the API": whether a browser is iOS/iPadOS
 * WebKit (where `window.print()` on a PDF iframe is unreliable and the home-screen app cannot
 * download blobs) is read from `navigator.standalone`, a property only iOS WebKit defines
 * (true when launched from the home screen, false in a tab). iPadOS in "desktop site" mode
 * still defines it, which a user-agent check would miss.
 */

export interface NavigatorLike {
  readonly standalone?: boolean;
  readonly canShare?: (data: ShareData) => boolean;
  readonly share?: (data: ShareData) => Promise<void>;
}

export interface Capabilities {
  /** iOS or iPadOS WebKit (see above). */
  readonly iosFamily: boolean;
  /** Launched from the home screen on iOS. */
  readonly iosStandalone: boolean;
  /** `navigator.share` accepts these files. */
  canShareFiles(files: readonly File[]): boolean;
}

export function detectCapabilities(nav: NavigatorLike): Capabilities {
  return {
    iosFamily: 'standalone' in nav,
    iosStandalone: nav.standalone === true,
    canShareFiles: (files) => {
      if (typeof nav.share !== 'function' || typeof nav.canShare !== 'function') return false;
      try {
        return nav.canShare({ files: [...files] });
      } catch {
        return false;
      }
    },
  };
}

export type SaveStrategy = 'download' | 'share' | 'open';
export type PrintStrategy = 'iframe' | 'share' | 'open';

/**
 * Anchor download everywhere, except the iOS home-screen app, where a blob download goes nowhere:
 * use the share sheet (Save to Files, Print, ...) and fall back to opening the file.
 */
export function chooseSaveStrategy(caps: Capabilities, files: readonly File[]): SaveStrategy {
  if (!caps.iosStandalone) return 'download';
  return caps.canShareFiles(files) ? 'share' : 'open';
}

/**
 * Desktop browsers print a PDF through a hidden iframe. On iOS/iPadOS the share sheet has a Print
 * action that honours Actual Size, so share first and fall back to opening the PDF.
 */
export function choosePrintStrategy(caps: Capabilities, file: File): PrintStrategy {
  if (!caps.iosFamily) return 'iframe';
  return caps.canShareFiles([file]) ? 'share' : 'open';
}
