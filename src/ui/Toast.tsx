import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

const TOAST_MS = 5_000;

interface ToastApi {
  show: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({
  children,
  dismissLabel,
}: {
  children: ReactNode;
  dismissLabel: string;
}) {
  const [message, setMessage] = useState<{ text: string } | null>(null);
  const show = useCallback((text: string) => {
    setMessage({ text });
  }, []);
  const api = useMemo(() => ({ show }), [show]);

  useEffect(() => {
    if (message === null) return;
    const timer = setTimeout(() => {
      setMessage(null);
    }, TOAST_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [message]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="pointer-events-none fixed inset-x-0 top-[calc(3.75rem+env(safe-area-inset-top))] z-40 flex justify-center px-4"
      >
        {message === null ? null : (
          <div className="rise pointer-events-auto flex max-w-md items-center gap-3 rounded-lg bg-fg py-2 ps-4 pe-2 text-bg shadow-lg">
            <span className="max-h-[30dvh] overflow-y-auto wrap-anywhere">{message.text}</span>
            <button
              type="button"
              onClick={() => {
                setMessage(null);
              }}
              className="focus-ring min-h-11 min-w-11 cursor-pointer rounded-md bg-transparent px-2 font-semibold text-bg underline"
            >
              {dismissLabel}
            </button>
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const value = useContext(ToastContext);
  if (!value) throw new Error('useToast must be used inside ToastProvider');
  return value;
}
