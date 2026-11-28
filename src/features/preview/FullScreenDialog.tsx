import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { useT } from '@/app/i18n';
import { IconButton } from '@/ui';

export interface FullScreenDialogProps {
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

/** Full-viewport native `<dialog>`: focus trap, Escape and inert background come from the browser. */
export function FullScreenDialog({ title, onClose, children }: FullScreenDialogProps) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-0 h-dvh max-h-none w-screen max-w-none bg-bg p-0 text-fg backdrop:bg-black/50"
    >
      <div className="flex h-dvh flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
        <header className="flex min-h-14 items-center gap-2 border-b border-border bg-chrome ps-[max(0.5rem,env(safe-area-inset-left))] pe-[max(0.5rem,env(safe-area-inset-right))]">
          <h2 id={titleId} className="flex-1 truncate px-2 text-base font-bold">
            {title}
          </h2>
          <IconButton label={t('inspector.close')} onClick={onClose}>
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
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">{children}</div>
      </div>
    </dialog>
  );
}
