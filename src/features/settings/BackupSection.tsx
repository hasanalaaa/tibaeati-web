import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/app/i18n';
import { appErrorOf, appErrorMessage } from '@/domain/errors';
import { markBusy } from '@/services/busy';
import { saveFile } from '@/services/print';
import { storage } from '@/services/storage';
import { Button, ConfirmDialog, TextField, Toggle, useToast } from '@/ui';
import { Section } from './Section';

type Mode = 'merge' | 'replace';
const MODES: readonly Mode[] = ['merge', 'replace'];
const MIN_PASSPHRASE = 8;

interface Pending {
  readonly file: File;
  readonly encrypted: boolean;
}

export function BackupSection() {
  const { t } = useI18n();
  const toast = useToast();
  const [mode, setMode] = useState<Mode>('merge');
  const [pending, setPending] = useState<Pending | null>(null);
  const [encrypt, setEncrypt] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [repeat, setRepeat] = useState('');
  const [unlock, setUnlock] = useState('');
  const tooShort = passphrase.length < MIN_PASSPHRASE;
  const mismatch = repeat !== passphrase;
  const fileInput = useRef<HTMLInputElement>(null);

  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const selection = useRef(0);
  async function guarded(action: () => Promise<string>): Promise<void> {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    const release = markBusy();
    try {
      toast.show(await action());
    } catch (error) {
      toast.show(t(appErrorMessage(appErrorOf(error) ?? { code: 'storageUnavailable' })));
    } finally {
      working.current = false;
      setBusy(false);
      release();
    }
  }

  const [ready, setReady] = useState<{ blob: Blob; name: string } | null>(null);

  useEffect(() => (ready ? markBusy() : undefined), [ready]);

  /** Saves the backup; only a file that actually left the device counts as a backup. */
  const saveBackup = async (blob: Blob, name: string): Promise<string> => {
    const outcome = await saveFile(blob, name);
    if (outcome === 'needsGesture') {
      setReady({ blob, name });
      return t('settings.backup.tapToSave');
    }
    setReady(null);
    if (outcome === 'cancelled') return t('settings.backup.notSaved');
    if (outcome === 'opened') return t('settings.backup.opened');
    await storage().backup.markBackedUp();
    return t('settings.backup.exported');
  };

  const exportAll = () =>
    guarded(async () => {
      setReady(null);
      let missing = 0;
      const onMissing = (count: number) => {
        missing = count;
      };
      const blob = await storage().backup.exportAll(
        encrypt ? { passphrase, onMissing } : { onMissing },
      );
      const date = new Date().toISOString().slice(0, 10);
      const saved = await saveBackup(blob, `tibaeati-backup-${date}.${encrypt ? 'tbk' : 'zip'}`);
      // B5: say so when some projects in the file already lack an image on this device.
      return missing > 0
        ? `${saved} ${t('settings.backup.missingFiles', { count: missing })}`
        : saved;
    });

  const importFile = (file: File, unlockWith?: string) =>
    guarded(async () => {
      setReady(null);
      const result = await storage().backup.importAll(
        file,
        unlockWith === undefined ? { mode } : { mode, passphrase: unlockWith },
      );
      const done = t('settings.backup.imported', {
        projects: result.projects,
        blobs: result.blobs,
      });
      const notes = [
        result.missingFiles
          ? t('settings.backup.missingFiles', { count: result.missingFiles })
          : '',
        result.keptUnreadable
          ? t('settings.backup.keptUnreadable', { count: result.keptUnreadable })
          : '',
      ].filter(Boolean);
      return [done, ...notes].join(' ');
    });

  return (
    <Section title={t('settings.backup')}>
      <p className="mb-3 text-fg-muted">{t('settings.backup.body')}</p>
      <Toggle
        label={t('settings.backup.encrypt')}
        disabled={busy}
        checked={encrypt}
        onChange={(enabled) => {
          setReady(null);
          setEncrypt(enabled);
          setPassphrase('');
          setRepeat('');
        }}
        className="mb-2"
      />
      {encrypt ? (
        <div className="mb-3 space-y-2">
          <p className="text-sm text-fg-muted">{t('settings.backup.encrypt.note')}</p>
          <TextField
            label={t('settings.backup.passphrase')}
            type="password"
            autoComplete="new-password"
            disabled={busy}
            value={passphrase}
            {...(passphrase && tooShort ? { error: t('settings.backup.passphrase.short') } : {})}
            onChange={(e) => {
              setReady(null);
              setPassphrase(e.target.value);
            }}
          />
          <TextField
            label={t('settings.backup.passphrase.repeat')}
            type="password"
            autoComplete="new-password"
            disabled={busy}
            value={repeat}
            {...(repeat && mismatch ? { error: t('settings.backup.passphrase.mismatch') } : {})}
            onChange={(e) => {
              setReady(null);
              setRepeat(e.target.value);
            }}
          />
        </div>
      ) : null}
      <Button
        disabled={busy || (encrypt && (tooShort || mismatch))}
        onClick={() => {
          void exportAll();
        }}
      >
        {t('settings.backup.export')}
      </Button>
      {ready ? (
        <Button
          disabled={busy}
          className="ms-2"
          onClick={() => {
            void guarded(() => saveBackup(ready.blob, ready.name));
          }}
        >
          {t('settings.backup.saveNow')}
        </Button>
      ) : null}
      <p role="status" aria-live="polite">
        {busy ? t('settings.backup.working') : null}
      </p>
      <fieldset disabled={busy || pending !== null} className="mt-4 border-0 p-0">
        <legend className="mb-2 text-sm font-semibold">{t('settings.backup.mode')}</legend>
        <div className="flex flex-wrap gap-2">
          {MODES.map((value) => (
            <Button
              key={value}
              variant={mode === value ? 'primary' : 'secondary'}
              aria-pressed={mode === value}
              onClick={() => {
                selection.current += 1;
                setMode(value);
              }}
            >
              {t(`settings.backup.mode.${value}`)}
            </Button>
          ))}
        </div>
      </fieldset>
      <Button
        variant="secondary"
        disabled={busy}
        className="mt-3"
        onClick={() => {
          fileInput.current?.click();
        }}
      >
        {t('settings.backup.import')}
      </Button>
      {/* No accept filter: iOS greys out the encrypted .tbk type it does not know. */}
      <input
        ref={fileInput}
        type="file"
        hidden
        aria-label={t('settings.backup.import')}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file || working.current) return;
          const version = ++selection.current;
          void storage()
            .backup.isEncrypted(file)
            .then((encrypted) => {
              if (version !== selection.current || working.current) return;
              if (encrypted || mode === 'replace') setPending({ file, encrypted });
              else void importFile(file);
            })
            .catch(() => {
              if (version === selection.current) toast.show(t('appError.invalidBackup'));
            });
        }}
      />
      <ConfirmDialog
        open={pending !== null}
        title={t(
          pending?.encrypted ? 'settings.backup.unlock.title' : 'settings.backup.replace.title',
        )}
        confirmLabel={t(
          mode === 'replace' ? 'settings.backup.replace.confirm' : 'settings.backup.unlock.confirm',
        )}
        cancelLabel={t('common.cancel')}
        onCancel={() => {
          setPending(null);
          setUnlock('');
        }}
        onConfirm={() => {
          const chosen = pending;
          setPending(null);
          setUnlock('');
          if (chosen) void importFile(chosen.file, chosen.encrypted ? unlock : undefined);
        }}
      >
        {mode === 'replace' ? <p>{t('settings.backup.replace.body')}</p> : null}
        {pending?.encrypted ? (
          <TextField
            className="mt-3"
            label={t('settings.backup.passphrase')}
            type="password"
            autoComplete="off"
            value={unlock}
            onChange={(e) => {
              setUnlock(e.target.value);
            }}
          />
        ) : null}
      </ConfirmDialog>
    </Section>
  );
}
