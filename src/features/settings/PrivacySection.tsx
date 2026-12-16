import { useEffect, useState } from 'react';
import { useT } from '@/app/i18n';
import type { AppSettings } from '@/domain/models/appSettings';
import {
  PIN_PATTERN,
  deviceAuthAvailable,
  hashPin,
  registerDeviceCredential,
  verifyDeviceCredential,
  verifyPin,
} from '@/services/lock';
import { liveQuery, storage } from '@/services/storage';
import { Button, SelectField, TextField, Toggle } from '@/ui';

const IDLE_MINUTES = [1, 5, 15, 0] as const;
import { Section } from './Section';

const withoutSecrets = ({
  lockCredentialId: _id,
  lockPinHash: _hash,
  lockPinSalt: _salt,
  ...rest
}: AppSettings): AppSettings => rest;

const digits = (value: string) => value.replace(/\D/g, '').slice(0, 6);

type PinMode = 'set' | 'disable' | undefined;

/** PrivacySettingsView: any change of the lock needs a successful authentication first (D14). */
export function PrivacySection() {
  const t = useT();
  const [settings, setSettings] = useState<AppSettings | undefined>(undefined);
  const [device, setDevice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [pinMode, setPinMode] = useState<PinMode>(undefined);
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');

  useEffect(() => {
    const subscription = liveQuery(() => storage().settings.current()).subscribe({
      next: setSettings,
      error: () => undefined,
    });
    let live = true;
    void deviceAuthAvailable().then((ok) => {
      if (live) setDevice(ok);
    });
    return () => {
      live = false;
      subscription.unsubscribe();
    };
  }, []);

  if (!settings) return null;
  const store = storage().settings;

  const closePin = () => {
    setPinMode(undefined);
    setPin('');
    setPin2('');
  };

  async function guarded(action: () => Promise<void>): Promise<void> {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch {
      setError(t('privacy.authFailed'));
    } finally {
      setBusy(false);
    }
  }

  function toggleLock(on: boolean): void {
    if (!settings) return;
    if (on) {
      if (!device) {
        setPinMode('set');
        return;
      }
      void guarded(async () => {
        const id = await registerDeviceCredential(t('app.name'));
        await store.update((s) => ({
          ...withoutSecrets(s),
          privacyLockEnabled: true,
          lockCredentialId: id,
        }));
      });
      return;
    }
    const { lockCredentialId } = settings;
    if (lockCredentialId !== undefined) {
      void guarded(async () => {
        await verifyDeviceCredential(lockCredentialId);
        await store.update((s) => ({ ...withoutSecrets(s), privacyLockEnabled: false }));
      });
    } else if (settings.lockPinHash !== undefined) {
      setPinMode('disable');
    } else {
      void store.update((s) => ({ ...withoutSecrets(s), privacyLockEnabled: false }));
    }
  }

  async function submitPin(): Promise<void> {
    if (!settings) return;
    setError(undefined);
    if (pinMode === 'set') {
      if (!PIN_PATTERN.test(pin) || pin !== pin2) {
        setError(t('privacy.pin.mismatch'));
        return;
      }
      await guarded(async () => {
        const { hash, salt } = await hashPin(pin);
        await store.update((s) => ({
          ...withoutSecrets(s),
          privacyLockEnabled: true,
          lockPinHash: hash,
          lockPinSalt: salt,
        }));
        closePin();
      });
      return;
    }
    const { lockPinHash, lockPinSalt } = settings;
    if (lockPinHash === undefined || lockPinSalt === undefined) return;
    setBusy(true);
    const ok = await verifyPin(pin, lockPinHash, lockPinSalt).catch(() => false);
    setBusy(false);
    if (!ok) {
      setPin('');
      setError(t('privacy.pin.wrong'));
      return;
    }
    await store.update((s) => ({ ...withoutSecrets(s), privacyLockEnabled: false }));
    closePin();
  }

  return (
    <Section title={t('privacy.title')}>
      <Toggle
        label={t('privacy.lockToggle')}
        checked={settings.privacyLockEnabled}
        disabled={busy || pinMode !== undefined}
        onChange={toggleLock}
      />
      <p className="mb-2 text-sm text-fg-muted">{t('privacy.recovery.notice')}</p>
      {!settings.privacyLockEnabled && device && pinMode === undefined ? (
        <Button
          variant="ghost"
          className="mb-1 px-0 text-sm"
          disabled={busy}
          onClick={() => {
            setError(undefined);
            setPinMode('set');
          }}
        >
          {t('privacy.pin.use')}
        </Button>
      ) : null}
      {pinMode ? (
        <form
          className="my-2 space-y-3 rounded-2xl bg-input p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submitPin();
          }}
        >
          <p className="font-semibold">
            {t(pinMode === 'set' ? 'privacy.pin.setTitle' : 'privacy.pin.enterTitle')}
          </p>
          <TextField
            label={t('privacy.pin.label')}
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            value={pin}
            onChange={(e) => {
              setPin(digits(e.currentTarget.value));
            }}
          />
          {pinMode === 'set' ? (
            <TextField
              label={t('privacy.pin.confirm')}
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={6}
              value={pin2}
              onChange={(e) => {
                setPin2(digits(e.currentTarget.value));
              }}
            />
          ) : null}
          <div className="flex gap-2">
            <Button type="submit" className="flex-1" disabled={busy || pin.length !== 6}>
              {t(pinMode === 'set' ? 'privacy.pin.save' : 'privacy.pin.confirmOff')}
            </Button>
            <Button type="button" variant="secondary" onClick={closePin}>
              {t('common.cancel')}
            </Button>
          </div>
        </form>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-warning">
          {error}
        </p>
      ) : null}
      {settings.privacyLockEnabled ? (
        <SelectField
          label={t('privacy.idle.label')}
          value={String(settings.privacyIdleLockMinutes)}
          onChange={(value) => {
            void store.update((s) => ({ ...s, privacyIdleLockMinutes: Number(value) }));
          }}
          options={IDLE_MINUTES.map((m) => ({
            value: String(m),
            label: m === 0 ? t('privacy.idle.never') : t('privacy.idle.minutes', { count: m }),
          }))}
        />
      ) : null}
      <Toggle
        label={t('privacy.hideToggle')}
        checked={settings.privacyHideInSwitcher}
        onChange={(on) => {
          void store.update((s) => ({ ...s, privacyHideInSwitcher: on }));
        }}
      />
      <p className="mt-2 text-xs text-fg-subtle">{t('privacy.note')}</p>
      <p className="mt-1 text-xs text-fg-subtle">{t('privacy.scope')}</p>
    </Section>
  );
}
