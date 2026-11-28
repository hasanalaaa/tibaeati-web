import {
  addPlugins,
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

/**
 * Service worker: precaches the whole app at install (every screen works offline afterwards) and
 * reports progress to open pages so the first visit can show an install bar.
 */
interface WorkerScope {
  __WB_MANIFEST: (string | { url: string; revision: string | null })[];
  clients: {
    matchAll: (options: {
      includeUncontrolled: boolean;
      type: 'window';
    }) => Promise<{ postMessage: (message: unknown) => void }[]>;
    claim: () => Promise<void>;
  };
  skipWaiting: () => Promise<void>;
  addEventListener: (
    type: 'activate' | 'message',
    listener: (event: { waitUntil: (p: Promise<unknown>) => void; data?: unknown }) => void,
  ) => void;
}
const sw = self as unknown as WorkerScope;

// Written as `self.__WB_MANIFEST` so the build can inject the precache list here.
const manifest = (self as unknown as WorkerScope).__WB_MANIFEST;
// Workbox caches each URL once even when the build lists it twice (manifest icons).
const total = new Set(manifest.map((entry) => (typeof entry === 'string' ? entry : entry.url)))
  .size;
let done = 0;

async function broadcast(message: unknown): Promise<void> {
  for (const client of await sw.clients.matchAll({ includeUncontrolled: true, type: 'window' })) {
    client.postMessage(message);
  }
}

addPlugins([
  {
    cacheDidUpdate: async () => {
      done += 1;
      await broadcast({ type: 'PRECACHE_PROGRESS', done, total });
    },
  },
]);
precacheAndRoute(manifest);
cleanupOutdatedCaches();
// Hash routing: every navigation is the app shell.
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html')));

sw.addEventListener('activate', (event) => {
  // The first install takes over this page at once, so later lazy chunks come from the cache.
  event.waitUntil(sw.clients.claim().then(() => broadcast({ type: 'PRECACHE_DONE' })));
});

// "Update" button in Settings (registerType 'prompt').
sw.addEventListener('message', (event) => {
  const data = event.data as { type?: string } | undefined;
  if (data?.type === 'SKIP_WAITING') void sw.skipWaiting();
});
