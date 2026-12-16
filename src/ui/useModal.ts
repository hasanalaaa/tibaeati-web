import { useLayoutEffect, useRef } from 'react';

/** Keep native focus trapping, and restore keyboard focus even if the dialog unmounts. */
export function useModal(open: boolean) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) return;
    const trigger = document.activeElement;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected && !trigger.closest('[inert]'))
        trigger.focus({ preventScroll: true });
    };
  }, [open]);
  return ref;
}
