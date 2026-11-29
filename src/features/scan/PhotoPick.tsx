import { useCallback, useEffect, useRef, useState } from 'react';
import { useT } from '@/app/i18n';
import { ScannerError, scanFromPrinter } from '@/services/scanner';
import { liveQuery, storage } from '@/services/storage';
import { Button } from '@/ui';

export interface PickedPhoto {
  readonly file: File;
  readonly url: string;
}

/** A picked photo with its preview URL; the URL is revoked on replace and on unmount. */
export function usePickedPhoto(): [PickedPhoto | undefined, (file: File | undefined) => void] {
  const [photo, setPhoto] = useState<PickedPhoto | undefined>(undefined);
  const current = useRef<PickedPhoto | undefined>(undefined);
  const pick = useCallback((file: File | undefined) => {
    if (current.current) URL.revokeObjectURL(current.current.url);
    const next = file ? { file, url: URL.createObjectURL(file) } : undefined;
    current.current = next;
    setPhoto(next);
  }, []);
  useEffect(
    () => () => {
      if (current.current) URL.revokeObjectURL(current.current.url);
    },
    [],
  );
  return [photo, pick];
}

/** Photo picker tile (MatchVerificationView capture card / wizard step 3). */
export function PhotoPick({
  label,
  a11yLabel,
  photo,
  disabled = false,
  onFile,
}: {
  readonly label: string;
  readonly a11yLabel: string;
  readonly photo: PickedPhoto | undefined;
  readonly disabled?: boolean;
  readonly onFile: (file: File) => void;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <label
        className={`focus-within:focus-ring flex cursor-pointer flex-col items-center gap-2 rounded-2xl border p-3 ${
          photo ? 'border-accent' : 'border-border'
        } ${disabled ? 'pointer-events-none opacity-60' : ''}`}
      >
        <input
          type="file"
          accept="image/*"
          className="sr-only"
          aria-label={a11yLabel}
          disabled={disabled}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file) onFile(file);
          }}
        />
        <span className="flex h-22 w-16 items-center justify-center overflow-hidden rounded-lg bg-input">
          {photo ? (
            <img src={photo.url} alt="" className="size-full object-cover" />
          ) : (
            <svg viewBox="0 0 24 24" className="size-7 text-fg-subtle" aria-hidden>
              <path
                d="M6 3h8l4 4v14H6zM14 3v4h4M12 11v6M9 14h6"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </span>
        <span className="text-sm font-semibold">{label}</span>
      </label>
      <PrinterScan disabled={disabled} onFile={onFile} />
    </div>
  );
}

/** Scan through the paired printer scanner; hidden until a scanner is linked in Settings. */
function PrinterScan({
  disabled,
  onFile,
}: {
  readonly disabled: boolean;
  readonly onFile: (file: File) => void;
}) {
  const t = useT();
  const [code, setCode] = useState<string | undefined>(undefined);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const abort = useRef<AbortController | undefined>(undefined);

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
      abort.current?.abort();
    };
  }, []);

  if (!code) return null;

  async function scan(paired: string): Promise<void> {
    abort.current = new AbortController();
    setScanning(true);
    setError(undefined);
    try {
      onFile(await scanFromPrinter(paired, abort.current.signal));
    } catch (failure) {
      if (abort.current.signal.aborted) return;
      setError(t(`scanner.error.${failure instanceof ScannerError ? failure.code : 'network'}`));
    } finally {
      if (!abort.current.signal.aborted) setScanning(false);
    }
  }

  return (
    <>
      <Button
        variant="secondary"
        disabled={disabled || scanning}
        aria-busy={scanning}
        onClick={() => void scan(code)}
      >
        {scanning ? t('scanner.scanning') : t('scanner.scan')}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </>
  );
}
