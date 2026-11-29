import { useCallback, useEffect, useRef, useState } from 'react';
import { useT } from '@/app/i18n';
import { renderPdfPage } from '@/services/pdf';
import { CANVAS_PIXEL_BUDGET } from '@/services/image';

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

const isPdf = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

/**
 * A printer app's scan usually arrives as a PDF: one page becomes the sheet image, at 300 dpi
 * (an A4 page is ~8.7 MP, under the 12 MP cap) so measurements keep full precision. A page past
 * the end falls back to the last page, so a one-page back scan still works.
 */
async function sheetImage(file: File, pageIndex: number): Promise<{ file: File; pages: number }> {
  if (!isPdf(file)) return { file, pages: 1 };
  const { png, pageCount } = await renderPdfPage(file, pageIndex, {
    dpi: 300,
    maxPixels: CANVAS_PIXEL_BUDGET,
  });
  const name = `${file.name.replace(/\.pdf$/i, '')}-${String(pageIndex + 1)}.png`;
  return { file: new File([png], name, { type: 'image/png' }), pages: pageCount };
}

/** Photo or scan picker tile (MatchVerificationView capture card / wizard step 3). */
export function PhotoPick({
  label,
  a11yLabel,
  photo,
  disabled = false,
  pdfPage = 0,
  onFile,
  onSecondPage,
}: {
  readonly label: string;
  readonly a11yLabel: string;
  readonly photo: PickedPhoto | undefined;
  readonly disabled?: boolean;
  /** Which page of a picked PDF this tile reads (a duplex scan puts the back on page 2). */
  readonly pdfPage?: number;
  readonly onFile: (file: File) => void;
  /** Called with page 2 when a picked PDF has more than one page (fills the back tile too). */
  readonly onSecondPage?: (file: File) => void;
}) {
  const t = useT();
  const [converting, setConverting] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = disabled || converting;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <label
        className={`focus-within:focus-ring flex cursor-pointer flex-col items-center gap-2 rounded-2xl border p-3 ${
          photo ? 'border-accent' : 'border-border'
        } ${busy ? 'pointer-events-none opacity-60' : ''}`}
      >
        <input
          type="file"
          accept="image/*,application/pdf"
          className="sr-only"
          aria-label={a11yLabel}
          disabled={busy}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (!file) return;
            setFailed(false);
            setConverting(isPdf(file));
            sheetImage(file, pdfPage)
              .then(async (sheet) => {
                onFile(sheet.file);
                if (onSecondPage && pdfPage === 0 && sheet.pages > 1) {
                  onSecondPage((await sheetImage(file, 1)).file);
                }
              })
              .catch(() => {
                setFailed(true);
              })
              .finally(() => {
                setConverting(false);
              });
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
      {failed ? (
        <p role="alert" className="text-sm text-warning">
          {t('scan.pick.pdfFailed')}
        </p>
      ) : null}
    </div>
  );
}
