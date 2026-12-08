import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { IconButton } from './IconButton';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  closeLabel: string;
  /** `bottom` slides up from the bottom edge (phones); `full` covers the viewport. */
  variant?: 'bottom' | 'full';
  /** Controls placed in the header, before the close button. */
  headerActions?: ReactNode;
  /** Fixed row below the scrolling content. */
  footer?: ReactNode;
  /** Receives key presses from anywhere inside the sheet. */
  onKeyDown?: (event: React.KeyboardEvent<HTMLDialogElement>) => void;
  children: ReactNode;
}

const FRAME: Record<NonNullable<SheetProps['variant']>, string> = {
  bottom:
    'fixed inset-x-0 bottom-0 top-auto m-0 max-h-[88dvh] w-full max-w-none rounded-t-xl border-x-0 border-b-0 sm:inset-x-auto sm:start-1/2 sm:max-w-2xl sm:-translate-x-1/2 sm:rtl:translate-x-1/2',
  full: 'fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none rounded-none border-0',
};

/** Native modal `<dialog>`: focus trap, Escape and inert background come from the browser. */
export function Sheet({
  open,
  onClose,
  title,
  closeLabel,
  variant = 'bottom',
  headerActions,
  footer,
  onKeyDown,
  children,
}: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    // The dialog element itself is the keyboard scope; its children hold the focusable controls.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onKeyDown={onKeyDown}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className={`${FRAME[variant]} flex-col overflow-hidden border border-border bg-surface-strong p-0 text-fg shadow-lg backdrop:bg-[rgb(10_14_26/0.5)] backdrop:backdrop-blur-[2px] open:flex`}
    >
      {open ? (
        <>
          <header className="flex min-h-14 shrink-0 items-center gap-2 border-b border-border ps-4 pe-2 pt-[env(safe-area-inset-top)]">
            <h2 id={titleId} className="flex-1 truncate text-lg font-extrabold">
              {title}
            </h2>
            {headerActions}
            <IconButton label={closeLabel} onClick={onClose}>
              <svg
                aria-hidden="true"
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
              >
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </IconButton>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">{children}</div>
          {footer ? (
            <footer className="shrink-0 border-t border-border p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              {footer}
            </footer>
          ) : null}
        </>
      ) : null}
    </dialog>
  );
}
