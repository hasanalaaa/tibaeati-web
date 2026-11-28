import { useEffect, useState } from 'react';
import type { PreviewPageInfo } from './pageSequence';
import type { RenderPage } from './renderPage';

export type BitmapsState =
  | { readonly status: 'loading' }
  | { readonly status: 'error' }
  | { readonly status: 'ready'; readonly bitmaps: readonly ImageBitmap[] };

/**
 * Renders `pages` one after another (never in parallel) and closes the bitmaps when the
 * component unmounts or the inputs change.
 */
export function useBitmaps(
  render: RenderPage,
  pages: readonly PreviewPageInfo[],
  dpi: number,
  format: 'image/png' | 'image/jpeg',
  guides: 'project' | 'none',
): BitmapsState {
  const [state, setState] = useState<BitmapsState>({ status: 'loading' });
  useEffect(() => {
    const controller = new AbortController();
    const made: ImageBitmap[] = [];
    void (async () => {
      try {
        for (const page of pages) {
          made.push(await render(page, { dpi, format, guides, signal: controller.signal }));
        }
        if (controller.signal.aborted) return;
        setState({ status: 'ready', bitmaps: [...made] });
      } catch {
        if (!controller.signal.aborted) setState({ status: 'error' });
      }
    })();
    return () => {
      controller.abort();
      for (const bitmap of made) bitmap.close();
    };
  }, [render, pages, dpi, format, guides]);
  return state;
}
