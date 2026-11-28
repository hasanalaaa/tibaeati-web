import { useEffect, useState } from 'react';
import { activePrinter } from '@/domain/models/printerState';
import type { SavedPrinter } from '@/domain/models/printerState';
import { liveQuery, storage } from '@/services/storage';

export type SavedPrinterResult =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; printer: SavedPrinter | undefined; isActive: boolean };

/** Live view of one saved printer; `printer` is undefined when the id is unknown. */
export function useSavedPrinter(id: string): SavedPrinterResult {
  const [result, setResult] = useState<SavedPrinterResult>({ status: 'loading' });
  useEffect(() => {
    const subscription = liveQuery(() => storage().printers.current()).subscribe({
      next: (state) => {
        setResult({
          status: 'ready',
          printer: state.savedPrinters.find((p) => p.id === id),
          isActive: activePrinter(state)?.id === id,
        });
      },
      error: () => {
        setResult({ status: 'error' });
      },
    });
    return () => {
      subscription.unsubscribe();
    };
  }, [id]);
  return result;
}
