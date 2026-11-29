import { useSyncExternalStore } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { anyTabBusy } from '@/services/busy';

/** First-visit install of the offline copy (the service worker precaches the whole app). */
export type InstallState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'installing'; readonly done: number; readonly total: number }
  | { readonly phase: 'ready' };

let needRefresh = false;
let install: InstallState = { phase: 'idle' };
let applyUpdate: (() => Promise<void>) | undefined;
const listeners = new Set<() => void>();
const notify = () => {
  listeners.forEach((listener) => listener());
};

function setInstall(next: InstallState): void {
  install = next;
  notify();
}

/** Only a first install shows progress; updates use the Settings "update" prompt instead. */
const firstInstall = () => navigator.serviceWorker.controller === null;

export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent<unknown>) => {
    const data = event.data as { type?: string; done?: number; total?: number } | null;
    if (data?.type === 'PRECACHE_PROGRESS' && (install.phase === 'installing' || firstInstall())) {
      setInstall({ phase: 'installing', done: data.done ?? 0, total: data.total ?? 0 });
    } else if (data?.type === 'PRECACHE_DONE' && install.phase === 'installing') {
      setInstall({ phase: 'ready' });
      setTimeout(() => {
        setInstall({ phase: 'idle' });
      }, 1800);
    }
  });
  applyUpdate = registerSW({
    onNeedRefresh() {
      needRefresh = true;
      notify();
    },
    onRegisteredSW(_url, registration) {
      const worker = registration?.installing;
      if (!worker || !firstInstall()) return;
      if (install.phase === 'idle') setInstall({ phase: 'installing', done: 0, total: 0 });
      worker.addEventListener('statechange', () => {
        // A failed install must never leave the app behind the install screen.
        if (worker.state === 'redundant') setInstall({ phase: 'idle' });
      });
    },
    onRegisterError() {
      setInstall({ phase: 'idle' });
    },
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let blocked = false;

/**
 * Activating the new worker reloads every open tab, so it waits until no tab has unsaved edits or
 * a running export (PWA-UPD). When one does, `blocked` explains why nothing happened.
 */
async function updateWhenIdle(): Promise<void> {
  blocked = await anyTabBusy();
  notify();
  if (!blocked) await applyUpdate?.();
}

export function usePwaUpdate(): { needRefresh: boolean; blocked: boolean; update: () => void } {
  const pending = useSyncExternalStore(subscribe, () => needRefresh);
  const isBlocked = useSyncExternalStore(subscribe, () => blocked);
  return { needRefresh: pending, blocked: isBlocked, update: () => void updateWhenIdle() };
}

export function useInstallState(): InstallState {
  return useSyncExternalStore(subscribe, () => install);
}
