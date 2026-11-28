import { useEffect, useState } from 'react';
import { storage } from '@/services/storage';

/** An object URL for a stored image, revoked when the file name changes or the view unmounts. */
export function useBlobUrl(fileName: string | undefined): string | undefined {
  const [entry, setEntry] = useState<{ fileName: string; url: string } | undefined>(undefined);
  useEffect(() => {
    if (fileName === undefined) return;
    let created: string | undefined;
    let live = true;
    void storage()
      .blobs.get(fileName)
      .then((blob) => {
        if (!live || !blob) return;
        created = URL.createObjectURL(blob);
        setEntry({ fileName, url: created });
      })
      .catch(() => undefined);
    return () => {
      live = false;
      if (created !== undefined) URL.revokeObjectURL(created);
    };
  }, [fileName]);
  // A stale URL from the previous file is never shown.
  return entry !== undefined && entry.fileName === fileName ? entry.url : undefined;
}
