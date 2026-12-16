import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AppSettings } from '@/domain/models/appSettings';
import { verifyDeviceCredential, verifyPin } from '@/services/lock';
import { Button, TextField } from '@/ui';
import { useT } from './i18n';

const IDLE_CHECK_MS = 15_000;
/** Wrong PINs allowed before a wait; each further wrong PIN doubles it, starting here. */
const FREE_PIN_TRIES = 5;
const FIRST_PIN_WAIT_MS = 30_000;

/** QA-L2: while covered, shortcuts, paste and drops must not reach the app behind the cover. */
const BLOCKED_EVENTS = ['keydown', 'paste', 'drop', 'dragover'] as const;
const isShortcut = (e: Event): boolean =>
  e instanceof KeyboardEvent && (e.ctrlKey || e.metaKey || e.altKey);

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
  const failures = useRef(0);
  const [waitUntil, setWaitUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());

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
  const coveredNow = useRef(covered);
  useEffect(() => {
    coveredNow.current = covered;
  }, [covered]);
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

  // QA-L2: the dialog keeps focus inside, but events still bubble to window listeners (editor
  // shortcuts, paste-to-import). Stop them at the dialog; anything aimed elsewhere is cancelled.
  useEffect(() => {
    if (!covered) return;
    const isInside = (e: Event) =>
      e.target instanceof Node && cover.current?.contains(e.target) === true;
    // Aimed outside the cover (the page behind it): cancel before any app listener sees it.
    const outside = (e: Event) => {
      if (isInside(e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    // Inside the cover (typing or pasting the PIN): let it happen, but do not let it bubble on.
    const inside = (e: Event) => {
      if (e.type === 'keydown' && !isShortcut(e)) return;
      e.stopPropagation();
    };
    const dialog = cover.current;
    for (const type of BLOCKED_EVENTS) {
      window.addEventListener(type, outside, { capture: true });
      dialog?.addEventListener(type, inside);
    }
    return () => {
      for (const type of BLOCKED_EVENTS) {
        window.removeEventListener(type, outside, { capture: true });
        dialog?.removeEventListener(type, inside);
      }
    };
  }, [covered]);

  // QA-L5: a countdown for the wait after too many wrong PINs.
  useEffect(() => {
    if (waitUntil <= now) return;
    const timer = window.setTimeout(() => {
      setNow(Date.now());
    }, 1_000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [waitUntil, now]);
  const waitSeconds = Math.max(0, Math.ceil((waitUntil - now) / 1_000));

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
    if (authenticating || Date.now() < waitUntil) return;
    setAuthenticating(true);
    setError(undefined);
    const ok = await verifyPin(pin, hash, salt).catch(() => false);
    setAuthenticating(false);
    setPin('');
    if (ok) {
      failures.current = 0;
      setUnlocked(true);
      return;
    }
    failures.current += 1;
    const extra = failures.current - FREE_PIN_TRIES;
    if (extra >= 0) {
      setWaitUntil(Date.now() + FIRST_PIN_WAIT_MS * 2 ** Math.min(extra, 6));
      setNow(Date.now());
    }
    setError(t('privacy.pin.wrong'));
  }

  return (
    <>
      {/* QA-L1: even if the cover were closed, nothing behind it can be used while covered. */}
      <div className="contents" inert={covered}>
        {children}
      </div>
      <dialog
        ref={cover}
        aria-label={t('app.name')}
        // QA-L1: Esc and the Android back gesture must not close the lock (Chrome close watchers).
        {...{ closedby: 'none' }}
        onCancel={(e) => {
          e.preventDefault();
        }}
        onClose={() => {
          if (coveredNow.current) cover.current?.showModal();
        }}
        className="m-0 flex h-dvh max-h-none w-screen max-w-none flex-col items-center justify-center-safe overflow-y-auto gap-4 border-0 bg-bg p-6 text-fg not-open:hidden"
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
              <Button
                type="submit"
                disabled={authenticating || pin.length !== 6 || waitSeconds > 0}
              >
                {t('privacy.pin.unlock')}
              </Button>
              {waitSeconds > 0 ? (
                <p role="status" className="text-center text-sm text-fg-muted">
                  {t('privacy.pin.wait', { seconds: waitSeconds })}
                </p>
              ) : null}
            </form>
          ) : null
        ) : null}
        {locked && error ? (
          <p role="alert" className="text-center text-sm text-warning">
            {error}
          </p>
        ) : null}
        {locked && !hidden ? (
          <details className="max-w-sm text-center text-sm text-fg-muted">
            <summary className="focus-ring cursor-pointer min-h-11 py-3 font-semibold text-accent">
              {t('privacy.recovery.title')}
            </summary>
            <p>{t('privacy.recovery.help')}</p>
          </details>
        ) : null}
      </dialog>
    </>
  );
}
