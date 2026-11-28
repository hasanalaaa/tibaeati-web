import { useEffect, useState } from 'react';
import type { PrinterState } from '@/domain/models/printerState';
import { liveQuery, storage } from '@/services/storage';

export type PrinterStateResult =
  { status: 'loading' } | { status: 'error' } | { status: 'ready'; state: PrinterState };

/** Live printer document: re-emits on every change, in any tab. */
export function usePrinterState(): PrinterStateResult {
  const [result, setResult] = useState<PrinterStateResult>({ status: 'loading' });
  useEffect(() => {
    const subscription = liveQuery(() => storage().printers.current()).subscribe({
      next: (state) => {
        setResult({ status: 'ready', state });
      },
      error: () => {
        setResult({ status: 'error' });
      },
    });
    return () => {
      subscription.unsubscribe();
    };
  }, []);
  return result;
}
