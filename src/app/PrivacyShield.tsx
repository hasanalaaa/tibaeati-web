import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AppSettings } from '@/domain/models/appSettings';
import { verifyDeviceCredential, verifyPin } from '@/services/lock';
import { Button, TextField } from '@/ui';
import { useT } from './i18n';

const IDLE_CHECK_MS = 15_000;

/**
 * PrivacyShieldView: covers the app while locked, and (when "hide in switcher" is on) whenever the
 * page is hidden. Leaving the page re-locks. The cover is a modal <dialog>, so it sits above any
 * other open dialog and makes the content inert.
 */
export function PrivacyShield({
  settings,
  children,
}: {
  readonly settings: AppSettings;
  readonly children: ReactNode;
}) {
  const t = useT();
  const cover = useRef<HTMLDialogElement>(null);
  const [unlocked, setUnlocked] = useState(false);
  const [hidden, setHidden] = useState(() => document.visibilityState === 'hidden');
  const [prevEnabled, setPrevEnabled] = useState(settings.privacyLockEnabled);
  const [authenticating, setAuthenticating] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [pin, setPin] = useState('');

  // Turning the lock on in this session never locks the user out of it (Swift: unlocked = true).
  if (prevEnabled !== settings.privacyLockEnabled) {
    setPrevEnabled(settings.privacyLockEnabled);
    if (settings.privacyLockEnabled) setUnlocked(true);
  }

  const { lockCredentialId: credentialId, lockPinHash: pinHash, lockPinSalt: pinSalt } = settings;
  // A lock with no stored secret could never be opened; treat it as off instead of locking out.
  const hasSecret = credentialId !== undefined || (pinHash !== undefined && pinSalt !== undefined);
  const lockOn = settings.privacyLockEnabled && hasSecret;
  const locked = lockOn && !unlocked;
  const covered = locked || (settings.privacyHideInSwitcher && hidden);
  const shieldOn = useRef(false);
  useEffect(() => {
    shieldOn.current = lockOn || settings.privacyHideInSwitcher;
  }, [lockOn, settings.privacyHideInSwitcher]);

  useEffect(() => {
    const root = document.documentElement;
    const leave = () => {
      // A React render may come too late for the app-switcher snapshot; a class does not.
      if (shieldOn.current) root.classList.add('privacy-cover');
      setHidden(true);
      setUnlocked(false);
    };
    const back = () => {
      setHidden(false);
      // After React has opened the lock cover (state updates flush before the next frame).
      requestAnimationFrame(() => {
        root.classList.remove('privacy-cover');
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') leave();
      else back();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', back);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', back);
    };
  }, []);

  // LOCK-2: lock again after the chosen idle time while the app stays open.
  const idleMinutes = settings.privacyIdleLockMinutes;
  useEffect(() => {
    if (!lockOn || !unlocked || idleMinutes <= 0) return;
    let last = Date.now();
    const touch = () => {
      last = Date.now();
    };
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    for (const e of events) window.addEventListener(e, touch, { capture: true, passive: true });
    const timer = window.setInterval(() => {
      if (Date.now() - last >= idleMinutes * 60_000) setUnlocked(false);
    }, IDLE_CHECK_MS);
    return () => {
      for (const e of events) window.removeEventListener(e, touch, { capture: true });
      window.clearInterval(timer);
    };
  }, [lockOn, unlocked, idleMinutes]);

  useEffect(() => {
    const dialog = cover.current;
    if (!dialog) return;
    if (covered && !dialog.open) dialog.showModal();
    if (!covered && dialog.open) dialog.close();
  }, [covered]);

  async function unlockWithDevice(id: string): Promise<void> {
    if (authenticating) return;
    setAuthenticating(true);
    setError(undefined);
    try {
      await verifyDeviceCredential(id);
      setUnlocked(true);
    } catch {
      setError(t('privacy.authFailed'));
    } finally {
      setAuthenticating(false);
    }
  }

  async function unlockWithPin(hash: string, salt: string): Promise<void> {
    if (authenticating) return;
    setAuthenticating(true);
    setError(undefined);
    const ok = await verifyPin(pin, hash, salt).catch(() => false);
    setAuthenticating(false);
    setPin('');
    if (ok) setUnlocked(true);
    else setError(t('privacy.pin.wrong'));
  }

  return (
    <>
      {children}
      <dialog
        ref={cover}
        aria-label={t('app.name')}
        onCancel={(e) => {
          e.preventDefault();
        }}
        className="m-0 flex h-dvh max-h-none w-screen max-w-none flex-col items-center justify-center gap-4 border-0 bg-bg p-6 text-fg not-open:hidden"
      >
        <svg viewBox="0 0 24 24" className="size-14 text-accent" aria-hidden>
          <path
            d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6zM9.5 11V9.5a2.5 2.5 0 0 1 5 0V11M9 11h6v4H9z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
        </svg>
        <p className="text-xl font-bold">{t('app.name')}</p>
        {locked && !hidden ? (
          credentialId !== undefined ? (
            <Button disabled={authenticating} onClick={() => void unlockWithDevice(credentialId)}>
              {t('privacy.unlock')}
            </Button>
          ) : pinHash !== undefined && pinSalt !== undefined ? (
            <form
              className="flex w-full max-w-xs flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                void unlockWithPin(pinHash, pinSalt);
              }}
            >
              <TextField
                label={t('privacy.pin.enterTitle')}
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                value={pin}
                onChange={(e) => {
                  setPin(e.currentTarget.value.replace(/\D/g, ''));
                }}
              />
              <Button type="submit" disabled={authenticating || pin.length !== 6}>
                {t('privacy.pin.unlock')}
              </Button>
            </form>
          ) : null
        ) : null}
        {locked && error ? (
          <p role="alert" className="text-center text-sm text-warning">
            {error}
          </p>
        ) : null}
      </dialog>
    </>
  );
}
