import { useT } from './i18n';
import { useInstallState } from './pwa';

/**
 * First visit only: shows the offline copy being saved on the device, then confirms the app now
 * works without internet. Hidden for returning visits and for updates.
 */
export function InstallScreen() {
  const t = useT();
  const state = useInstallState();
  if (state.phase === 'idle') return null;
  const percent =
    state.phase === 'ready'
      ? 100
      : state.total > 0
        ? Math.min(100, Math.round((state.done / state.total) * 100))
        : undefined;

  return (
    <div
      data-installing
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-5 bg-bg p-6 text-center text-fg"
    >
      <img src="icons/icon-192.png" alt="" className="size-20 rounded-3xl shadow-sm" />
      <p className="text-xl font-bold">{t('app.name')}</p>
      <p className="font-semibold">
        {state.phase === 'ready' ? t('install.ready') : t('install.title')}
      </p>
      <div
        role="progressbar"
        aria-label={t('install.title')}
        aria-valuemin={0}
        aria-valuemax={100}
        {...(percent === undefined ? {} : { 'aria-valuenow': percent })}
        className="h-2.5 w-full max-w-xs overflow-hidden rounded-full bg-input"
      >
        <div
          className={`h-full rounded-full bg-accent transition-[width] duration-300 ${
            percent === undefined ? 'w-1/3 animate-pulse' : ''
          }`}
          style={percent === undefined ? undefined : { width: `${percent}%` }}
        />
      </div>
      <p className="max-w-xs text-sm text-fg-muted">
        {state.phase === 'ready'
          ? t('install.readyBody')
          : percent === undefined
            ? t('install.body')
            : `${percent}% · ${t('install.body')}`}
      </p>
    </div>
  );
}
