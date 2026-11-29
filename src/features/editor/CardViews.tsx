import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useT } from '@/app/i18n';
import { formatFixed } from '@/domain/format';
import { cardBackTitle, cardFrontTitle, cardTitle } from '@/domain/models/cardEntry';
import type { CardEntry } from '@/domain/models/cardEntry';
import type { CardImagePlacement } from '@/domain/models/cardImagePlacement';
import { LOCKED_TEMPLATES, exactSizeMM } from '@/domain/templates';
import { cardContentPlacement } from '@/services/image';
import { MAXIMUM_CARDS_PER_PROJECT } from '@/domain/constants';
import { Button, Menu, SegmentedControl } from '@/ui';
import type { Side } from './model/bulk';
import type { ImageDims } from './model/placementMath';
import { cardAspect } from './model/placementMath';
import { useBlobUrl } from './useBlobUrl';

/** Card boxes are laid out in this many units across; only the ratio matters. */
const UNIT = 1000;

/**
 * The image inside a card box, placed with the same maths the PDF writer uses
 * (cardImageDrawRect), expressed in percent of the box so it scales with the layout.
 */
export function CardPreview({
  fileName,
  dims,
  placement,
  quarterTurns = 0,
  aspect,
  children,
  className = '',
}: {
  readonly fileName: string | undefined;
  readonly dims: ImageDims | undefined;
  readonly placement: CardImagePlacement;
  readonly quarterTurns?: number;
  readonly aspect: number;
  readonly children?: ReactNode;
  readonly className?: string;
}) {
  const url = useBlobUrl(fileName);
  const card = { width: UNIT * aspect, height: UNIT };
  const content = dims ? cardContentPlacement(dims, card, placement, quarterTurns) : undefined;
  // The image sits in the turned frame, which is rotated about the card centre (as in the PDF).
  const frame =
    content && content.quarterTurns % 2 === 1 ? { width: card.height, height: card.width } : card;
  return (
    <div
      className={`relative overflow-hidden rounded-2xl bg-input ${className}`}
      style={{ aspectRatio: `${aspect}` }}
    >
      {url && content ? (
        <div
          className="pointer-events-none absolute top-1/2"
          style={{
            left: '50%',
            width: `${(frame.width / card.width) * 100}%`,
            height: `${(frame.height / card.height) * 100}%`,
            transform: `translate(-50%, -50%) rotate(${String(content.quarterTurns * 90)}deg)`,
          }}
        >
          <img
            src={url}
            alt=""
            draggable={false}
            className="absolute max-w-none select-none"
            style={{
              left: `${((content.drawRect.x + frame.width / 2) / frame.width) * 100}%`,
              top: `${((content.drawRect.y + frame.height / 2) / frame.height) * 100}%`,
              width: `${(content.drawRect.width / frame.width) * 100}%`,
              height: `${(content.drawRect.height / frame.height) * 100}%`,
            }}
          />
        </div>
      ) : null}
      {children}
    </div>
  );
}

export function FileButton({
  label,
  accept,
  multiple = false,
  capture,
  variant,
  onFiles,
  onOpen,
  onCancel,
}: {
  readonly label: string;
  readonly accept: string;
  readonly multiple?: boolean;
  readonly capture?: 'environment';
  readonly variant: 'primary' | 'secondary' | 'ghost';
  readonly onFiles: (files: File[]) => void;
  /** Right before the picker or camera opens (a camera can reload the page on low memory). */
  readonly onOpen?: () => void;
  readonly onCancel?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = input.current;
    if (!el || !onCancel) return;
    el.addEventListener('cancel', onCancel);
    return () => {
      el.removeEventListener('cancel', onCancel);
    };
  }, [onCancel]);
  return (
    <>
      <Button
        variant={variant}
        className="flex-1"
        onClick={() => {
          onOpen?.();
          input.current?.click();
        }}
      >
        {label}
      </Button>
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple={multiple}
        {...(capture ? { capture } : {})}
        // display:none keeps it out of the tab order and the accessibility tree.
        className="hidden"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = '';
          if (files.length > 0) onFiles(files);
        }}
      />
    </>
  );
}

/** Images, plus PDFs (scans), which the import expands into one image per page. */
export const imageFiles = (list: FileList | null | undefined): File[] =>
  Array.from(list ?? []).filter(
    (f) => f.type === '' || f.type.startsWith('image/') || f.type === 'application/pdf',
  );

/** ImagePickerCardView: preview, remove, edit, camera, add/change. Accepts dropped files too. */
export function CardSideView({
  title,
  fileName,
  dims,
  placement,
  quarterTurns,
  aspect,
  onFiles,
  onScan,
  onScanOpen,
  onScanCancel,
  onRemove,
  onEdit,
  onRotate,
}: {
  readonly title: string;
  readonly fileName: string | undefined;
  readonly dims: ImageDims | undefined;
  readonly placement: CardImagePlacement;
  readonly quarterTurns: number;
  readonly aspect: number;
  readonly onFiles: (files: File[]) => void;
  /** A camera photo: the card is found in it and flattened (DOCSCAN). */
  readonly onScan: (files: File[]) => void;
  readonly onScanOpen: () => void;
  readonly onScanCancel: () => void;
  readonly onRemove: () => void;
  readonly onEdit: () => void;
  readonly onRotate: () => void;
}) {
  const t = useT();
  const [over, setOver] = useState(false);
  const hasImage = fileName !== undefined;
  return (
    // A drop target only; the buttons below are the keyboard path.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <section
      aria-label={`${title}. ${hasImage ? t('picker.imageReady') : t('picker.choose')}`}
      className="space-y-3"
      onDragOver={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setOver(true);
      }}
      onDragLeave={() => {
        setOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setOver(false);
        const first = imageFiles(event.dataTransfer.files)[0];
        if (first) onFiles([first]);
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-semibold">{title}</h4>
        {hasImage ? (
          <span className="rounded-full bg-success-soft px-2.5 py-0.5 text-xs font-semibold text-success">
            {t('picker.ready')}
          </span>
        ) : null}
      </div>
      <CardPreview
        fileName={fileName}
        dims={dims}
        placement={placement}
        quarterTurns={quarterTurns}
        aspect={aspect}
        className={over ? 'ring-2 ring-accent' : ''}
      >
        {hasImage ? null : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-fg-muted">
            <svg
              viewBox="0 0 24 24"
              className="size-8"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              aria-hidden="true"
            >
              <rect x="3" y="5" width="18" height="14" rx="3" />
              <circle cx="9" cy="10" r="1.8" />
              <path d="m4 17 5-5 4 4 3-3 4 4" />
            </svg>
            <span className="text-sm">{t('picker.choose')}</span>
          </div>
        )}
      </CardPreview>
      <div className="flex gap-2">
        {hasImage ? (
          <Button variant="ghost" className="flex-1 text-danger" onClick={onRemove}>
            {t('picker.remove')}
          </Button>
        ) : null}
        <Button variant="secondary" className="flex-1" disabled={!hasImage} onClick={onEdit}>
          {t('picker.edit')}
        </Button>
        {hasImage ? (
          <Button variant="secondary" className="flex-1" onClick={onRotate}>
            {t('picker.rotate')}
          </Button>
        ) : null}
      </div>
      <div className="flex gap-2">
        <FileButton
          label={t('picker.scan')}
          accept="image/*"
          capture="environment"
          variant="secondary"
          onFiles={onScan}
          onOpen={onScanOpen}
          onCancel={onScanCancel}
        />
        <FileButton
          label={hasImage ? t('picker.change') : t('picker.add')}
          accept="image/*,application/pdf"
          variant="primary"
          onFiles={onFiles}
        />
      </div>
    </section>
  );
}

/** DuplexCardView: header with completion, front/back toggle and the active side. */
export function DuplexCard({
  card,
  dims,
  canDelete,
  cardCount,
  onDelete,
  onFiles,
  onScan,
  onScanOpen,
  onScanCancel,
  onRemove,
  onEdit,
  onRotate,
  onSwap,
  onDuplicate,
}: {
  readonly card: CardEntry;
  readonly dims: ReadonlyMap<string, ImageDims>;
  readonly canDelete: boolean;
  /** Cards in the whole project, so "Duplicate" stops at the project limit. */
  readonly cardCount: number;
  readonly onDelete: () => void;
  readonly onFiles: (side: Side, files: File[]) => void;
  readonly onScan: (side: Side, files: File[]) => void;
  readonly onScanOpen: (side: Side) => void;
  readonly onScanCancel: () => void;
  readonly onRemove: (side: Side) => void;
  readonly onEdit: (side: Side) => void;
  readonly onRotate: (side: Side) => void;
  readonly onSwap: () => void;
  readonly onDuplicate: () => void;
}) {
  const t = useT();
  const [side, setSide] = useState<Side>('front');
  const size = exactSizeMM(LOCKED_TEMPLATES[card.kind]);
  const sizeLabel = `${formatFixed(size.width, 2)} × ${formatFixed(size.height, 2)} mm`;
  const file = side === 'front' ? card.frontImageFileName : card.backImageFileName;
  const done = (s: Side) =>
    (s === 'front' ? card.frontImageFileName : card.backImageFileName) !== undefined;
  return (
    <article className="space-y-4 rounded-3xl border border-border bg-surface p-4 shadow-sm">
      <header className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="font-bold">{t(cardTitle(card))}</h3>
          <p
            className="font-mono text-xs text-fg-muted"
            dir="ltr"
            aria-label={t('editor.card.lockedSizeA11y', { size: sizeLabel })}
          >
            {sizeLabel}
          </p>
        </div>
        {(['front', 'back'] as const).map((s) => (
          <span
            key={s}
            className={`flex items-center gap-1 text-xs ${done(s) ? 'text-success' : 'text-fg-subtle'}`}
          >
            <span aria-hidden="true">{done(s) ? '●' : '○'}</span>
            {t(`editor.side.${s}`)}
          </span>
        ))}
        <Menu
          label={t('editor.card.menu', { card: t(cardTitle(card)) })}
          items={[
            {
              key: 'swap',
              label: t('editor.card.swap'),
              onSelect: onSwap,
              disabled: !done('front') && !done('back'),
            },
            {
              key: 'duplicate',
              label: t('editor.card.duplicate'),
              onSelect: onDuplicate,
              disabled: cardCount >= MAXIMUM_CARDS_PER_PROJECT,
            },
          ]}
        >
          <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="19" cy="12" r="1.8" />
          </svg>
        </Menu>
        {canDelete ? (
          <button
            type="button"
            onClick={onDelete}
            aria-label={t('editor.card.delete')}
            className="focus-ring flex size-11 shrink-0 items-center justify-center rounded-full text-danger hover:bg-danger-soft"
          >
            <svg
              viewBox="0 0 24 24"
              className="size-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
            </svg>
          </button>
        ) : null}
      </header>
      <SegmentedControl
        label={t(cardTitle(card))}
        options={[
          { value: 'front', label: t('editor.side.front') },
          { value: 'back', label: t('editor.side.back') },
        ]}
        value={side}
        onChange={setSide}
      />
      <CardSideView
        title={t(side === 'front' ? cardFrontTitle(card) : cardBackTitle(card))}
        fileName={file}
        dims={file === undefined ? undefined : dims.get(file)}
        placement={side === 'front' ? card.frontPlacement : card.backPlacement}
        quarterTurns={side === 'front' ? card.frontQuarterTurns : card.backQuarterTurns}
        aspect={cardAspect(card.kind)}
        onFiles={(files) => {
          onFiles(side, files);
        }}
        onScan={(files) => {
          onScan(side, files);
        }}
        onScanOpen={() => {
          onScanOpen(side);
        }}
        onScanCancel={onScanCancel}
        onRemove={() => {
          onRemove(side);
        }}
        onEdit={() => {
          onEdit(side);
        }}
        onRotate={() => {
          onRotate(side);
        }}
      />
    </article>
  );
}
