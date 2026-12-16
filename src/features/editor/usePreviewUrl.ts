import { useMemo, useSyncExternalStore } from 'react';

// The browser owns the URL only while the preview is mounted. No allocation in render,
// state updaters, or async callbacks that may finish after leaving the editor.
function previewSource(blob: Blob | undefined) {
  let url: string | undefined;
  return {
    subscribe: (notify: () => void) => {
      if (blob) url = URL.createObjectURL(blob);
      notify();
      return () => {
        if (url) URL.revokeObjectURL(url);
        url = undefined;
      };
    },
    read: () => url,
  };
}
export function usePreviewUrl(blob: Blob | undefined) {
  const source = useMemo(() => previewSource(blob), [blob]);
  return useSyncExternalStore(source.subscribe, source.read);
}
