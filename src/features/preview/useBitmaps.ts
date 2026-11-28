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
  // The result remembers the inputs it was made for: once they change, the cleanup below closes
  // those bitmaps, so they must never be returned again (drawing a closed bitmap throws in WebKit).
  const [state, setState] = useState<{
    readonly inputs: readonly unknown[];
    readonly result: BitmapsState;
  }>({ inputs: [], result: { status: 'loading' } });
  const inputs = [render, pages, dpi, format, guides];
  useEffect(() => {
    const made: ImageBitmap[] = [];
    const key = [render, pages, dpi, format, guides];
    const controller = new AbortController();
    void (async () => {
      try {
        for (const page of pages) {
          made.push(await render(page, { dpi, format, guides, signal: controller.signal }));
        }
        if (controller.signal.aborted) return;
        setState({ inputs: key, result: { status: 'ready', bitmaps: [...made] } });
      } catch {
        if (!controller.signal.aborted) setState({ inputs: key, result: { status: 'error' } });
      }
    })();
    return () => {
      controller.abort();
      for (const bitmap of made) bitmap.close();
    };
  }, [render, pages, dpi, format, guides]);
  const current =
    state.inputs.length === inputs.length && state.inputs.every((v, i) => v === inputs[i]);
  return current ? state.result : { status: 'loading' };
}
