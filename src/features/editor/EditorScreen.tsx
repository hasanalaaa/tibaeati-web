import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePreviewUrl } from './usePreviewUrl';
import { useLocation } from 'wouter';
import { useT } from '@/app/i18n';
import { randomId } from '@/domain/ids';
import { cardBackTitle, cardFrontTitle, isCardComplete } from '@/domain/models/cardEntry';
import { modeCardKinds } from '@/domain/modes';
import { canExport, blockingIssues } from '@/domain/preflight/types';
import { LOCKED_TEMPLATES, cardKindTitleKey } from '@/domain/templates';
import type { CardKind } from '@/domain/templates';
import { MAXIMUM_CARDS_PER_PROJECT } from '@/domain/constants';
import { orderCorners } from '@/domain/scan/docQuad';
import { findDocument, flattenDocument, type DocOutline } from '@/services/image';
import { cropToLoneCard, type ExtractedCard } from '@/services/scan';
import { Button, ConfirmDialog, IconButton, Popover, QuadEditor, Screen, useToast } from '@/ui';
import { AdjustSheet } from './AdjustSheet';
import { outlineUnits } from './scanOutline';
import { BatchSheet } from './BatchSheet';
import { EnhanceSheet } from './EnhanceSheet';
import { DuplexCard, FileButton, imageFiles } from './CardViews';
import {
  CalibrationPanel,
  ExportPanel,
  NamePanel,
  PreflightPanel,
  ProgressPanel,
  SetupPanel,
  TemplatePanel,
} from './EditorPanels';
import { imageOf, visibleCards } from './model/bulk';
import type { BulkTarget, Side } from './model/bulk';
import { canRedo, canUndo } from './model/editorState';
import { cardAspect } from './model/placementMath';
import { editorWarnings } from './model/warnings';
import { MAX_PICKED_IMAGES, type ImportResult, type ProjectEditor } from './useProjectEditor';

const cardMM = (kind: CardKind) => {
  const t = LOCKED_TEMPLATES[kind];
  const a = t.widthMicrometres / 1000;
  const b = t.heightMicrometres / 1000;
  return { longMM: Math.max(a, b), shortMM: Math.min(a, b) };
};

/** DOCSCAN: the side a camera photo is for, kept across a reload the camera may cause. */
interface PendingScan {
  readonly projectId: string;
  readonly cardId: string;
  readonly side: Side;
}
const PENDING_SCAN_KEY = 'tibaeati.pendingScan';

function readPendingScan(): PendingScan | undefined {
  try {
    const raw = sessionStorage.getItem(PENDING_SCAN_KEY);
    const value: unknown = raw === null ? undefined : JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return undefined;
    const { projectId, cardId, side } = value as Record<string, unknown>;
    return typeof projectId === 'string' &&
      typeof cardId === 'string' &&
      (side === 'front' || side === 'back')
      ? { projectId, cardId, side }
      : undefined;
  } catch {
    return undefined;
  }
}

function writePendingScan(pending: PendingScan | undefined): void {
  try {
    if (pending) sessionStorage.setItem(PENDING_SCAN_KEY, JSON.stringify(pending));
    else sessionStorage.removeItem(PENDING_SCAN_KEY);
  } catch {
    // Private mode or blocked storage: only the resume-after-reload convenience is lost.
  }
}

const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform);

/** The card editor (unified, housing, mixed). The project session comes from ProjectScreen. */
export function CardEditorScreen({ editor }: { readonly editor: ProjectEditor }) {
  const t = useT();
  const toast = useToast();
  const [, navigate] = useLocation();
  const { editor: state, dispatch, importFiles, dims, preflight, currentImage } = editor;
  const [adjusting, setAdjusting] = useState<{ cardId: string; side: Side } | undefined>();
  const [enhancing, setEnhancing] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [batchKind, setBatchKind] = useState<CardKind | undefined>(undefined);
  /** EDIT-CROP: a picked picture holding one card with margin around it. */
  const [cropOffer, setCropOffer] = useState<
    | {
        readonly cardId: string;
        readonly side: Side;
        readonly fileName: string;
        readonly card: ExtractedCard;
      }
    | undefined
  >(undefined);
  /** DOCSCAN: a camera photo whose card outline is being confirmed. */
  const [docScan, setDocScan] = useState<
    | {
        readonly cardId: string;
        readonly side: Side;
        readonly fileName: string;
        readonly photo: File;
        readonly outline: DocOutline;
        readonly card: ReturnType<typeof cardMM>;
      }
    | undefined
  >(undefined);
  const [resumeScan, setResumeScan] = useState<PendingScan | undefined>(readPendingScan);
  const scanUrl = usePreviewUrl(docScan?.photo);
  const cropUrl = usePreviewUrl(cropOffer?.card.png);
  const closeDocScan = useCallback(() => setDocScan(undefined), []);
  const closeCrop = useCallback(() => setCropOffer(undefined), []);

  const report = useCallback(
    (result: ImportResult) => {
      // Swift shows one alert: a duplicate message replaces the failure message.
      if (result.storageFull) toast.show(t('appError.storageFull'));
      else if (result.truncated)
        // The toast holds one message: say both when a cut batch also had duplicates.
        toast.show(
          [
            t('editor.import.limit', { count: MAX_PICKED_IMAGES }),
            ...(result.duplicates > 0
              ? [t('editor.import.duplicates', { count: result.duplicates })]
              : []),
          ].join(' '),
        );
      else if (result.duplicates > 0)
        toast.show(t('editor.import.duplicates', { count: result.duplicates }));
      else if (result.failed > 0) toast.show(t('editor.import.failed', { count: result.failed }));
    },
    [t, toast],
  );

  const bulk = useCallback(
    async (files: readonly File[], target: BulkTarget) => {
      const result = await importFiles(files);
      report(result);
      if (result.images.length === 0) return;
      const newIds = Array.from({ length: result.images.length }, () => randomId());
      dispatch({ type: 'bulkImport', images: result.images, target, newIds });
    },
    [dispatch, importFiles, report],
  );

  const setSide = useCallback(
    async (cardId: string, side: Side, files: readonly File[]) => {
      const picked = files[0];
      // A slow pick that lands after a newer one must not overwrite it.
      const before = currentImage(cardId, side) ?? null;
      // One side takes one image: a multi-page PDF gives its first page.
      const result = await importFiles(files.slice(0, 1), 1);
      report({ ...result, truncated: false });
      const image = result.images[0];
      if (!image || !picked) return;
      dispatch({ type: 'setImage', cardId, side, image, expectedFile: before });
      // Detection only offers; a failure just means no offer.
      const card = await cropToLoneCard(picked).catch(() => undefined);
      if (card) {
        setCropOffer({ cardId, side, fileName: image.fileName, card });
      }
    },
    [currentImage, dispatch, importFiles, report],
  );

  const scanSide = useCallback(
    async (cardId: string, kind: CardKind, side: Side, files: readonly File[]) => {
      writePendingScan(undefined);
      setResumeScan(undefined);
      const photo = files[0];
      const before = currentImage(cardId, side) ?? null;
      const result = await importFiles(files.slice(0, 1), 1);
      report({ ...result, truncated: false });
      const image = result.images[0];
      if (!image || !photo) return;
      // The photo goes in as taken; flattening replaces it, so it stays one undo away.
      dispatch({ type: 'setImage', cardId, side, image, expectedFile: before });
      const card = cardMM(kind);
      const outline = await findDocument(photo, card.longMM / card.shortMM).catch(() => undefined);
      if (!outline) return;
      setDocScan({ cardId, side, fileName: image.fileName, photo, outline, card });
    },
    [currentImage, dispatch, importFiles, report],
  );

  const sameBack = useCallback(
    async (kind: CardKind, files: readonly File[]) => {
      const result = await importFiles(files.slice(0, 1), 1);
      report({ ...result, truncated: false });
      const image = result.images[0];
      if (image) dispatch({ type: 'sameBack', kind, image });
    },
    [dispatch, importFiles, report],
  );

  const flushAndPreview = useCallback(async () => {
    if (!state || !preflight) return;
    if (!canExport(preflight)) {
      const first = blockingIssues(preflight)[0];
      toast.show(first ? t(first.detail) : t('editor.preview.failed'));
      return;
    }
    const id = await editor.flushForNavigation();
    if (id) navigate(`/project/${id}/preview`);
  }, [editor, navigate, preflight, state, t, toast]);

  // Desktop shortcuts: undo, redo, save now.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const mod = isMac() ? event.metaKey : event.ctrlKey;
      if (!mod) return;
      const target = event.target as HTMLElement | null;
      const typing = target?.closest('input, textarea, [contenteditable="true"]');
      const key = event.key.toLowerCase();
      // QA-E5: with a sheet open, undo/redo belong to that sheet, not to the project behind it.
      const sheetOpen = document.querySelector('dialog[open]') !== null;
      if (key === 's') {
        event.preventDefault();
        void editor.saveNow();
      } else if (!typing && !sheetOpen && key === 'z') {
        event.preventDefault();
        dispatch({ type: event.shiftKey ? 'redo' : 'undo' });
      } else if (!typing && !sheetOpen && key === 'y') {
        event.preventDefault();
        dispatch({ type: 'redo' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [dispatch, editor]);

  // Pasted images fill the empty sides like a page-level drop.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = imageFiles(event.clipboardData?.files);
      if (files.length === 0 || document.querySelector('dialog[open]') !== null) return;
      event.preventDefault();
      void bulk(files, { order: 'sequential' });
    };
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('paste', onPaste);
    };
  }, [bulk]);

  const warnings = useMemo(() => (state ? editorWarnings(state.project) : []), [state]);

  if (!state || !preflight) return null;

  const { project } = state;
  const cards = visibleCards(project);
  const completed = cards.filter(isCardComplete).length;
  const kinds = modeCardKinds(project.mode);
  const adjustCard = adjusting && project.cards.find((c) => c.id === adjusting.cardId);
  const adjustFile = adjustCard ? imageOf(adjustCard, adjusting.side) : undefined;
  const mod = isMac() ? '⌘' : 'Ctrl';
  const resumeCard =
    resumeScan?.projectId === project.id
      ? project.cards.find((c) => c.id === resumeScan.cardId)
      : undefined;
  const docUnits = docScan ? outlineUnits(docScan.outline, docScan.card.longMM) : undefined;

  return (
    // Page-level drop target; every action also has a button.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      className="flex h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom))] flex-col lg:block lg:h-auto"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) setDropping(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDropping(false);
        const files = imageFiles(event.dataTransfer.files);
        if (files.length > 0) void bulk(files, { order: 'sequential' });
      }}
    >
      <Screen
        contained
        title={t(`mode.${project.mode}.title`)}
        backLabel={t('nav.back')}
        onBack={() => {
          void editor.leave(() => {
            navigate('/');
          });
        }}
        actions={
          <>
            <IconButton
              label={t('editor.undo')}
              disabled={!canUndo(state)}
              onClick={() => {
                dispatch({ type: 'undo' });
              }}
            >
              <svg
                viewBox="0 0 24 24"
                className="size-5 rtl:-scale-x-100"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" />
              </svg>
            </IconButton>
            <IconButton
              label={t('editor.redo')}
              disabled={!canRedo(state)}
              onClick={() => {
                dispatch({ type: 'redo' });
              }}
            >
              <svg
                viewBox="0 0 24 24"
                className="size-5 rtl:-scale-x-100"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path d="m15 14 5-5-5-5M20 9H9a5 5 0 0 0 0 10h3" />
              </svg>
            </IconButton>
            <Popover
              label={t('editor.shortcuts.title')}
              icon={
                <svg
                  viewBox="0 0 24 24"
                  className="size-5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  aria-hidden="true"
                >
                  <rect x="2" y="6" width="20" height="12" rx="2" />
                  <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" />
                </svg>
              }
            >
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                <dt dir="ltr" className="font-mono">
                  {mod}+Z
                </dt>
                <dd>{t('editor.shortcuts.undo')}</dd>
                <dt dir="ltr" className="font-mono">
                  {mod}+⇧+Z
                </dt>
                <dd>{t('editor.shortcuts.redo')}</dd>
                <dt dir="ltr" className="font-mono">
                  {mod}+S
                </dt>
                <dd>{t('editor.shortcuts.save')}</dd>
                <dt dir="ltr" className="font-mono">
                  ← ↑ → ↓
                </dt>
                <dd>{t('editor.shortcuts.nudge')}</dd>
              </dl>
            </Popover>
          </>
        }
      >
        <p className="-mt-2 mb-4 text-fg-muted">
          {t(project.mode === 'mixed' ? 'editor.subtitle.mixed' : 'editor.subtitle.default')}
        </p>

        {dropping ? (
          <div className="pointer-events-none fixed inset-3 z-40 flex items-center justify-center rounded-3xl border-2 border-dashed border-accent bg-accent-soft/80 text-lg font-semibold text-accent">
            {t('editor.dropHint')}
          </div>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start">
          <div className="space-y-4">
            <ProgressPanel completed={completed} total={cards.length} ready={editor.hasAnyImage} />
            <PreflightPanel
              report={preflight}
              warnings={warnings}
              onFix={(fix) => dispatch({ type: 'applyFix', fix })}
            />
            {resumeScan && resumeCard ? (
              <section
                aria-label={t('editor.scan.resumeTitle')}
                className="space-y-3 rounded-3xl border border-warning bg-warning-soft p-4"
              >
                <p className="text-sm">{t('editor.scan.resume')}</p>
                <div className="flex gap-2">
                  <FileButton
                    label={t('editor.scan.retake')}
                    accept="image/*"
                    capture="environment"
                    variant="primary"
                    onOpen={() => {
                      writePendingScan(resumeScan);
                    }}
                    onFiles={(files) => {
                      void scanSide(resumeCard.id, resumeCard.kind, resumeScan.side, files);
                    }}
                  />
                  <Button
                    variant="ghost"
                    className="flex-1"
                    onClick={() => {
                      writePendingScan(undefined);
                      setResumeScan(undefined);
                    }}
                  >
                    {t('common.dismiss')}
                  </Button>
                </div>
              </section>
            ) : null}

            <h2 className="pt-2 text-lg font-bold">{t('editor.cards.title')}</h2>
            {kinds.map((kind) => {
              const ofKind = cards.filter((c) => c.kind === kind);
              const room = project.cards.length < MAXIMUM_CARDS_PER_PROJECT;
              return (
                <section key={kind} aria-label={t(cardKindTitleKey(kind))} className="space-y-3">
                  {kinds.length > 1 ? (
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold">{t(cardKindTitleKey(kind))}</h3>
                      <span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-semibold text-accent">
                        {t('editor.kind.count')} {ofKind.length}
                      </span>
                    </div>
                  ) : null}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                    <FileButton
                      label={t('editor.bulk.importFronts')}
                      accept="image/*,application/pdf"
                      multiple
                      variant="secondary"
                      onFiles={(files) => {
                        void bulk(files, { order: 'side', kind, side: 'front' });
                      }}
                    />
                    <FileButton
                      label={t('editor.bulk.importBacks')}
                      accept="image/*,application/pdf"
                      multiple
                      variant="secondary"
                      onFiles={(files) => {
                        void bulk(files, { order: 'side', kind, side: 'back' });
                      }}
                    />
                    <FileButton
                      label={t('editor.bulk.sameBack')}
                      accept="image/*,application/pdf"
                      variant="secondary"
                      onFiles={(files) => {
                        void sameBack(kind, files);
                      }}
                    />
                    <Button
                      variant="secondary"
                      onClick={() => {
                        if (!room) {
                          toast.show(t('editor.cards.max'));
                          return;
                        }
                        dispatch({ type: 'addCards', kind, ids: [randomId()] });
                      }}
                    >
                      {t('editor.bulk.addCard')}
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setBatchKind(kind);
                      }}
                    >
                      {t('editor.bulk.csv')}
                    </Button>
                  </div>
                  <div className="grid gap-4 md:grid-cols-2">
                    {ofKind.map((card) => (
                      <DuplexCard
                        key={card.id}
                        card={card}
                        dims={dims}
                        canDelete={ofKind.length > 1}
                        cardCount={project.cards.length}
                        onDelete={() => {
                          dispatch({ type: 'removeCard', cardId: card.id });
                        }}
                        onRotate={(side) => {
                          dispatch({ type: 'rotateSide', cardId: card.id, side });
                        }}
                        onSwap={() => {
                          dispatch({ type: 'swapSides', cardId: card.id });
                        }}
                        onDuplicate={() => {
                          dispatch({ type: 'duplicateCard', cardId: card.id, newId: randomId() });
                        }}
                        onFiles={(side, files) => {
                          void setSide(card.id, side, files);
                        }}
                        onScan={(side, files) => {
                          void scanSide(card.id, card.kind, side, files);
                        }}
                        onScanOpen={(side) => {
                          writePendingScan({ projectId: project.id, cardId: card.id, side });
                        }}
                        onScanCancel={() => {
                          writePendingScan(undefined);
                        }}
                        onRemove={(side) => {
                          dispatch({ type: 'removeImage', cardId: card.id, side });
                        }}
                        onEdit={(side) => {
                          setAdjusting({ cardId: card.id, side });
                        }}
                      />
                    ))}
                  </div>
                </section>
              );
            })}
          </div>

          <aside className="space-y-4 lg:sticky lg:top-4">
            <NamePanel
              name={project.name}
              onRename={(name) => {
                dispatch({ type: 'rename', name });
              }}
              onSaveNow={() => {
                void editor.saveNow();
              }}
              saveStatus={editor.saveStatus}
              canSave={editor.hasAnyImage || editor.everSaved}
              everSaved={editor.everSaved}
            />
            <TemplatePanel project={project} />
            <SetupPanel
              settings={project.settings}
              profileId={editor.profileId}
              dispatch={dispatch}
            />
            <CalibrationPanel
              project={project}
              dispatch={dispatch}
              update={editor.calibrationUpdate}
            />
            <ExportPanel
              settings={project.settings}
              profileId={editor.profileId}
              dispatch={dispatch}
            />
          </aside>
        </div>

        <div className="hidden h-28 lg:block" />
      </Screen>

      <div className="pointer-events-none flex shrink-0 justify-center px-4 py-2 lg:fixed lg:inset-x-0 lg:bottom-[calc(4.5rem+env(safe-area-inset-bottom))] lg:z-30">
        <button
          type="button"
          disabled={!editor.hasAnyImage}
          onClick={() => {
            void flushAndPreview();
          }}
          className="focus-ring pointer-events-auto flex min-h-14 w-full max-w-68 flex-col items-center justify-center rounded-full bg-accent px-6 py-2 text-on-accent shadow-lg transition active:scale-[0.988] disabled:cursor-not-allowed disabled:bg-fg-subtle disabled:active:scale-100 motion-reduce:transition-none"
        >
          <span className="font-bold">{t('editor.generate')}</span>
          <span className="text-xs opacity-90">{t('editor.generate.subtitle')}</span>
        </button>
      </div>

      {batchKind ? (
        <BatchSheet
          open
          kind={batchKind}
          editor={editor}
          onClose={() => {
            setBatchKind(undefined);
          }}
        />
      ) : null}
      <AdjustSheet
        key={adjusting ? `${adjusting.cardId}:${adjusting.side}` : 'closed'}
        open={adjustFile !== undefined}
        title={
          adjustCard
            ? t(adjusting.side === 'front' ? cardFrontTitle(adjustCard) : cardBackTitle(adjustCard))
            : ''
        }
        fileName={adjustFile}
        dims={adjustFile === undefined ? undefined : dims.get(adjustFile)}
        aspect={adjustCard ? cardAspect(adjustCard.kind) : 1}
        placement={
          adjustCard
            ? adjusting.side === 'front'
              ? adjustCard.frontPlacement
              : adjustCard.backPlacement
            : { scale: 1, offsetX: 0, offsetY: 0 }
        }
        quarterTurns={
          adjustCard
            ? adjusting.side === 'front'
              ? adjustCard.frontQuarterTurns
              : adjustCard.backQuarterTurns
            : 0
        }
        onChange={(placement) => {
          if (adjusting)
            dispatch({
              type: 'setPlacement',
              cardId: adjusting.cardId,
              side: adjusting.side,
              placement,
            });
        }}
        onEnhance={() => {
          setEnhancing(true);
        }}
        onClose={() => {
          setAdjusting(undefined);
        }}
      />
      {enhancing && adjusting && adjustFile !== undefined ? (
        <EnhanceSheet
          key={adjustFile}
          fileName={adjustFile}
          cardLongSideMM={adjustCard ? cardMM(adjustCard.kind).longMM : 85.6}
          onClose={() => {
            setEnhancing(false);
          }}
          onKeep={(blob) => {
            const target = adjusting;
            setEnhancing(false);
            void importFiles([new File([blob], 'enhanced.jpg', { type: 'image/jpeg' })]).then(
              ({ images }) => {
                const image = images[0];
                if (image) {
                  dispatch({
                    type: 'replaceImage',
                    cardId: target.cardId,
                    side: target.side,
                    fileName: image.fileName,
                    expectedFile: adjustFile,
                  });
                }
              },
            );
          }}
        />
      ) : null}
      {docScan && scanUrl && docUnits ? (
        <QuadEditor
          open
          single
          title={t('editor.scan.title')}
          imageUrl={scanUrl}
          widthMM={docUnits.width}
          heightMM={docUnits.height}
          boxes={[{ corners: docUnits.corners, edited: !docScan.outline.detected }]}
          label={(key, params) =>
            key === 'status.box' || key === 'status.none'
              ? t('editor.scan.status.card')
              : key === 'status.corner'
                ? t('editor.scan.status.corner', params)
                : t(`scanned.edit.${key}`, params)
          }
          onClose={closeDocScan}
          onApply={([box]) => {
            const scan = docScan;
            closeDocScan();
            if (!box) return;
            const quad = orderCorners(
              box.corners.map(([x, y]) => [x / docUnits.width, y / docUnits.height] as const),
            );
            toast.show(t('editor.scan.fitting'));
            void flattenDocument(scan.photo, quad, scan.card)
              .then((png) => importFiles([new File([png], 'card.png', { type: 'image/png' })]))
              .then((result) => {
                report(result);
                const image = result.images[0];
                // The side changed while flattening: keep what the user put there.
                if (!image || editor.currentImage(scan.cardId, scan.side) !== scan.fileName) return;
                dispatch({
                  type: 'setImage',
                  cardId: scan.cardId,
                  side: scan.side,
                  expectedFile: scan.fileName,
                  image,
                });
                toast.show(t('editor.scan.fitted'));
              })
              .catch(() => {
                toast.show(t('editor.scan.failed'));
              });
          }}
        />
      ) : null}
      <ConfirmDialog
        open={cropOffer !== undefined}
        title={t('editor.crop.title')}
        confirmLabel={t('editor.crop.confirm')}
        cancelLabel={t('editor.crop.cancel')}
        onCancel={closeCrop}
        onConfirm={() => {
          const offer = cropOffer;
          closeCrop();
          if (!offer) return;
          const card = project.cards.find((c) => c.id === offer.cardId);
          // The side was changed while the card was being found: the offer is stale.
          if (!card || imageOf(card, offer.side) !== offer.fileName) return;
          void importFiles([new File([offer.card.png], 'card.png', { type: 'image/png' })]).then(
            (result) => {
              report(result);
              const image = result.images[0];
              if (image) {
                dispatch({
                  type: 'setImage',
                  cardId: offer.cardId,
                  side: offer.side,
                  expectedFile: offer.fileName,
                  image,
                });
              }
            },
          );
        }}
      >
        <p className="mb-3 text-sm">{t('editor.crop.body')}</p>
        {cropOffer ? (
          <img
            src={cropUrl}
            alt={t('editor.crop.preview')}
            className="mx-auto max-h-48 rounded-md border border-border"
          />
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
