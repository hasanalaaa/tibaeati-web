import { useEffect, useState } from 'react';
import { useT } from '@/app/i18n';
import {
  ScannerError,
  formatScannerCode,
  normalizeScannerCode,
  scannerStatus,
} from '@/services/scanner';
import type { ScannerStatus } from '@/services/scanner';
import { liveQuery, storage } from '@/services/storage';
import { Button, TextField } from '@/ui';
import { Section } from './Section';

type Result = ScannerStatus | ScannerError;

/** Pairs the app with the scanner helper on a home computer and shows whether it is online. */
export function ScannerSection() {
  const t = useT();
  const [code, setCode] = useState<string | undefined | null>(null); // null: not loaded yet
  const [input, setInput] = useState('');
  const [invalid, setInvalid] = useState(false);
  // Tagged with the check it answers, so a new check shows "checking" without a reset.
  const [result, setResult] = useState<{ key: string; value: Result } | undefined>(undefined);
  const [round, setRound] = useState(0);

  useEffect(() => {
    const subscription = liveQuery(() => storage().settings.current()).subscribe({
      next: (s) => {
        setCode(s.scannerCode);
      },
      error: () => {
        setCode(undefined);
      },
    });
    return () => {
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!code) return;
    const abort = new AbortController();
    const key = `${code}:${round}`;
    scannerStatus(code, abort.signal).then(
      (value) => {
        setResult({ key, value });
      },
      (error: unknown) => {
        if (abort.signal.aborted) return;
        setResult({
          key,
          value: error instanceof ScannerError ? error : new ScannerError('network'),
        });
      },
    );
    return () => {
      abort.abort();
    };
  }, [code, round]);

  const save = (next: string | undefined) =>
    storage().settings.update(({ scannerCode: _old, ...s }) =>
      next ? { ...s, scannerCode: next } : s,
    );

  if (code === null) return null;
  const status = result?.key === `${code}:${round}` ? result.value : 'checking';

  return (
    <Section title={t('scanner.section')}>
      {code ? (
        <div className="space-y-3">
          <p role="status" className="font-semibold">
            {status === 'checking'
              ? t('scanner.checking')
              : status instanceof ScannerError
                ? t(`scanner.error.${status.code}`)
                : status.online
                  ? t('scanner.online', { name: status.scanner ?? '—' })
                  : t('scanner.error.offline')}
          </p>
          <p className="text-sm text-fg-muted" dir="ltr">
            {formatScannerCode(code)}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setRound((r) => r + 1);
              }}
            >
              {t('scanner.recheck')}
            </Button>
            <Button variant="secondary" onClick={() => void save(undefined)}>
              {t('scanner.unlink')}
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const next = normalizeScannerCode(input);
            setInvalid(!next);
            if (next) void save(next);
          }}
        >
          <p className="text-fg-muted">{t('scanner.intro')}</p>
          <ol className="list-decimal space-y-2 ps-5 text-sm">
            <li>
              {t('scanner.step1')}{' '}
              <a href="helper/tibaeati-scan.mjs" download className="font-semibold text-accent">
                {t('scanner.download')}
              </a>
            </li>
            <li>
              {t('scanner.step2')}
              <code
                dir="ltr"
                className="mt-1 block rounded-md bg-input px-2 py-1 font-mono text-xs select-all"
              >
                node ~/Downloads/tibaeati-scan.mjs
              </code>
            </li>
            <li>{t('scanner.step3')}</li>
          </ol>
          <TextField
            label={t('scanner.code')}
            dir="ltr"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            placeholder="XXXX-XXXX-XXXX-XXXX"
            value={input}
            onChange={(e) => {
              setInput(e.currentTarget.value);
              setInvalid(false);
            }}
            {...(invalid ? { error: t('scanner.invalid') } : {})}
          />
          <Button type="submit" disabled={input.trim() === ''}>
            {t('scanner.link')}
          </Button>
        </form>
      )}
      <p className="mt-3 text-xs text-fg-subtle">{t('scanner.privacy')}</p>
    </Section>
  );
}
