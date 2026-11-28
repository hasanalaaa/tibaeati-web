import { useCallback, useEffect, useRef, useState } from 'react';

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
    <label
      className={`focus-within:focus-ring flex flex-1 cursor-pointer flex-col items-center gap-2 rounded-2xl border p-3 ${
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
  );
}
