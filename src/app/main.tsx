import { StrictMode } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { AppearanceProvider } from './appearance';
import { ErrorBoundary } from './ErrorBoundary';
import { I18nProvider } from './i18n';
import { InstallScreen } from './InstallScreen';
import { registerServiceWorker } from './pwa';
import { answerBusyQueries } from '@/services/busy';
import { recordError } from '@/services/diag';
import { storage, sweepWhenIdle } from '@/services/storage';
import { ToastProvider } from '@/ui';
import { useT } from './i18n';
import './index.css';

function Toasts({ children }: { children: ReactNode }) {
  const t = useT();
  return <ToastProvider dismissLabel={t('common.dismiss')}>{children}</ToastProvider>;
}

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element');

registerServiceWorker();
answerBusyQueries();

// Names only: an error's message can carry file or project names.
window.addEventListener('error', (event) => {
  recordError(`uncaught:${event.error instanceof Error ? event.error.name : 'Error'}`);
});
window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
  recordError(
    `rejection:${event.reason instanceof Error ? event.reason.name : typeof event.reason}`,
  );
});

// Orphaned-file cleanup once per start, after the first screen has settled.
setTimeout(() => {
  sweepWhenIdle(storage().gc).catch((error: unknown) => {
    recordError(`blobGc:${error instanceof Error ? error.name : 'Error'}`);
  });
}, 20_000);

if (import.meta.env.MODE === 'test-e2e') {
  void import('./testHook').then((m) => {
    m.installTestHook();
  });
}

createRoot(container).render(
  <StrictMode>
    <I18nProvider>
      <AppearanceProvider>
        <ErrorBoundary>
          <Toasts>
            <App />
            <InstallScreen />
          </Toasts>
        </ErrorBoundary>
      </AppearanceProvider>
    </I18nProvider>
  </StrictMode>,
);
