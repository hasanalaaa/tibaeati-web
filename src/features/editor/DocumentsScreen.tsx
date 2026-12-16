import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { useT } from '@/app/i18n';
import { markBusy } from '@/services/busy';
import type { MessageKey } from '@/app/i18n';
import { formatFixed } from '@/domain/format';
import { DocumentLayoutError } from '@/domain/documents/layout';
import { randomId } from '@/domain/ids';
import { orderCorners } from '@/domain/scan/docQuad';
import { DEFAULT_PLACEMENT } from '@/domain/models/cardImagePlacement';
import {
  DOCUMENT_TEMPLATES,
  documentJobSizeMM,
  createDocumentJob,
} from '@/domain/models/documentJob';
import type { DocumentJob, DocumentPage, DocumentTemplate } from '@/domain/models/documentJob';
import { PAPER_SIZES, PAPER_SIZE_IDS } from '@/domain/models/projectSettings';
import type { PaperSizeOption } from '@/domain/models/projectSettings';
import { findDocument, flattenDocument, type DocOutline } from '@/services/image';
import {
  MAX_IMPORTED_PDF_PAGES,
  exportDocumentPage,
  exportDocumentPdf,
  renderPdfPage,
  validatePdf,
} from '@/services/pdf';
import { printPdf, saveFile } from '@/services/print';
import { storage } from '@/services/storage';
import {
  Button,
  Card,
  IconButton,
  NumberField,
  QuadEditor,
  Screen,
  SelectField,
  Toggle,
  useToast,
} from '@/ui';
import { AdjustSheet } from './AdjustSheet';
import { FileButton } from './CardViews';
import { NamePanel } from './EditorPanels';
import { outlineUnits } from './scanOutline';
import { usePreviewUrl } from './usePreviewUrl';
import { errorText, MAX_PICKED_IMAGES, type ProjectEditor } from './useProjectEditor';

// Sizes defined by ISO/IEC 7810 (ID-1 and ID-3); the app ships no document artwork or templates.
const ISO_7810: ReadonlySet<DocumentTemplate> = new Set([
  'passportData',
  'passportOpenPortrait',
  'passportOpenLandscape',
  'drivingLicense',
]);
const isPassport = (t: DocumentTemplate) => t.startsWith('passport');
const PREVIEW_DEBOUNCE_MS = 400;

function Icon({ d }: { readonly d: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

/** DocumentStudioView: passport, licence, A4/A5, custom and PDF documents at their real size. */
export function DocumentsScreen({ editor }: { readonly editor: ProjectEditor }) {
  const t = useT();
  const toast = useToast();
  const [, navigate] = useLocation();
  const { editor: state, dispatch } = editor;
  const [busy, setBusy] = useState<'import' | 'export' | undefined>(undefined);
  useEffect(() => (busy === undefined ? undefined : markBusy()), [busy]);
  const [previewPage, setPreviewPage] = useState(0);
  const [preview, setPreview] = useState<
    | { blob: Blob; count: number; page: number; key: string }
    | { error: string; key: string }
    | undefined
  >(undefined);
  const [editing, setEditing] = useState<string | undefined>(undefined);
  /** DOCS-2: an image page whose document edges are being marked (scan or crop). */
  const [outlining, setOutlining] = useState<
    | {
        readonly pageId: string;
        readonly fileName: string;
        readonly blob: Blob;
        readonly outline: DocOutline;
      }
    | undefined
  >(undefined);
  const outlineUrl = usePreviewUrl(outlining?.blob);
  const closeOutline = useCallback(() => setOutlining(undefined), []);

  const job: DocumentJob = state?.project.documentJob ?? createDocumentJob('a4');
  const paper: PaperSizeOption = state?.project.settings.paperSize ?? 'a4';
  const title =
    state && state.project.name !== ''
      ? state.project.name
      : state
        ? t(`mode.${state.project.mode}.title`)
        : '';
  const key = useMemo(() => JSON.stringify([job, paper]), [job, paper]);
  const previewUrl = usePreviewUrl(
    job.pages.length && preview?.key === key && 'blob' in preview ? preview.blob : undefined,
  );
  // A crop finishes after a few seconds; it must land on the job as it is then, not as it was.
  const latestJob = useRef(job);
  useEffect(() => {
    latestJob.current = job;
  });

  // Preview = the real export of the visible page only, rasterised: exactly what will print.
  useEffect(() => {
    if (job.pages.length === 0) return;
    const run = new AbortController();
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const one = await exportDocumentPage(job, paper, previewPage, {
            loadBlob: (name) => storage().blobs.get(name),
            signal: run.signal,
          });
          const page = await renderPdfPage(one.pdf, 0);
          if (run.signal.aborted) return;
          setPreview({ blob: page.png, count: one.pageCount, page: one.index, key });
        } catch (error) {
          if (run.signal.aborted) return;
          const message =
            error instanceof DocumentLayoutError
              ? t(
                  error.key as MessageKey,
                  error.fileName === undefined ? {} : { fileName: error.fileName },
                )
              : errorText(t, error);
          setPreview({ error: message, key });
        }
      })();
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      run.abort();
    };
  }, [key, previewPage, job, paper, t]);

  if (!state) return null;
  const mode = state.project.mode;
  const size = documentJobSizeMM(job);
  const current = preview?.key === key ? preview : undefined;
  const pageCount = current && 'count' in current ? current.count : 0;
  const shownPage = current && 'page' in current ? current.page : previewPage;
  const longMM = Math.max(size.width, size.height);
  const units = outlining ? outlineUnits(outlining.outline, longMM) : undefined;

  const setJob = (next: Partial<DocumentJob>, coalesce?: string) => {
    dispatch({
      type: 'setDocumentJob',
      job: { ...job, ...next },
      ...(coalesce === undefined ? {} : { coalesce }),
    });
  };
  const setPages = (pages: DocumentPage[]) => {
    setJob({ pages });
  };
  const newPage = (source: DocumentPage['source']): DocumentPage => ({
    id: randomId(),
    source,
    quarterTurns: 0,
    placement: DEFAULT_PLACEMENT,
    fillFrame: false,
  });

  const room = MAX_IMPORTED_PDF_PAGES - job.pages.length;
  const addImages = async (files: File[]): Promise<DocumentPage[]> => {
    if (files.length > room) {
      toast.show(t('docs.limit.sourcePages'));
      return [];
    }
    setBusy('import');
    try {
      // A PDF expands into pages: never render more than the job has room for.
      const limit = Math.min(room, MAX_PICKED_IMAGES);
      const result = await editor.importFiles(files, limit);
      let limited = false;
      if (result.storageFull) toast.show(t('appError.storageFull'));
      else if (result.truncated) {
        limited = true;
        toast.show(
          limit < MAX_PICKED_IMAGES
            ? t('docs.limit.sourcePages')
            : t('editor.import.limit', { count: MAX_PICKED_IMAGES }),
        );
      } else if (result.failed > 0) toast.show(t('editor.import.failed', { count: result.failed }));
      // QA-D2: the import took a while; build on the job as it is now, not as it was at the tap,
      // so edits made meanwhile (copies, turns, a finished crop) are kept.
      const latest = latestJob.current;
      const space = Math.max(0, MAX_IMPORTED_PDF_PAGES - latest.pages.length);
      // A PDF can expand into more pages than the files counted against `room`.
      const added = result.images
        .slice(0, space)
        .map((img) => newPage({ kind: 'image', fileName: img.fileName }));
      // QA-D4: say so when pages were left out, instead of dropping them silently.
      if (added.length < result.images.length && !limited) toast.show(t('docs.limit.sourcePages'));
      if (added.length > 0) {
        dispatch({
          type: 'setDocumentJob',
          job: { ...latest, pages: [...latest.pages, ...added] },
        });
      }
      return added;
    } finally {
      setBusy(undefined);
    }
  };

  /** DOCS-2: find the document in `blob` and let the user confirm or move its four corners. */
  const outlinePage = async (pageId: string, fileName: string, blob: Blob) => {
    const outline = await findDocument(blob, size.width / size.height).catch(() => undefined);
    if (!outline) {
      toast.show(t('docs.crop.failed'));
      return;
    }
    setOutlining({ pageId, fileName, blob, outline });
  };
  const scan = async (files: File[]) => {
    const photo = files[0];
    // The photo goes in as taken; the straightened page replaces it, one undo away.
    const page = (await addImages(files.slice(0, 1)))[0];
    if (photo && page?.source.kind === 'image') {
      await outlinePage(page.id, page.source.fileName, photo);
    }
  };
  const cropPage = async (page: DocumentPage) => {
    if (page.source.kind !== 'image') return;
    const blob = await storage().blobs.get(page.source.fileName);
    if (blob) await outlinePage(page.id, page.source.fileName, blob);
    else toast.show(t('appError.missingImage', { fileName: page.source.fileName }));
  };
  const applyOutline = (corners: readonly (readonly [number, number])[]) => {
    const target = outlining;
    const scale = units;
    closeOutline();
    if (!target || !scale) return;
    const quad = orderCorners(
      corners.map(([x, y]) => [x / scale.width, y / scale.height] as const),
    );
    toast.show(t('docs.crop.working'));
    void flattenDocument(target.blob, quad)
      .then((png) => editor.importFiles([new File([png], 'document.png', { type: 'image/png' })]))
      .then((result) => {
        if (result.storageFull) toast.show(t('appError.storageFull'));
        const image = result.images[0];
        const now = latestJob.current;
        const still = now.pages.find((p) => p.id === target.pageId);
        // The page was removed or replaced meanwhile: keep what the user has now.
        if (!image || still?.source.kind !== 'image' || still.source.fileName !== target.fileName) {
          return;
        }
        dispatch({
          type: 'setDocumentJob',
          job: {
            ...now,
            pages: now.pages.map((p) =>
              p.id === target.pageId
                ? {
                    ...p,
                    source: { kind: 'image', fileName: image.fileName },
                    placement: DEFAULT_PLACEMENT,
                  }
                : p,
            ),
          },
        });
        toast.show(t('docs.crop.done'));
      })
      .catch(() => {
        toast.show(t('docs.crop.failed'));
      });
  };
  const addPdf = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setBusy('import');
    try {
      const count = await validatePdf(file);
      if (count > room) {
        toast.show(t('docs.limit.sourcePages'));
        return;
      }
      const fileName = await storage().blobs.put(file, { mimeType: 'application/pdf' });
      const pages = Array.from({ length: count }, (_, i) =>
        newPage({ kind: 'pdf', fileName, page: i + 1 }),
      );
      // QA-D2: as above, append to the job as it is after the wait.
      const latest = latestJob.current;
      if (latest.pages.length + pages.length > MAX_IMPORTED_PDF_PAGES) {
        toast.show(t('docs.limit.sourcePages'));
        return;
      }
      const wasEmpty = latest.pages.length === 0;
      dispatch({
        type: 'setDocumentJob',
        job: {
          ...latest,
          pages: [...latest.pages, ...pages],
          ...(wasEmpty && mode === 'documents' ? { originalPDFPages: true } : {}),
        },
      });
    } catch (error) {
      toast.show(errorText(t, error));
    } finally {
      setBusy(undefined);
    }
  };

  const exportDoc = async (kind: 'pdf' | 'print') => {
    setBusy('export');
    try {
      await editor.saveNow();
      const pdf = await exportDocumentPdf(job, paper, {
        loadBlob: (name) => storage().blobs.get(name),
      });
      const fileName = `${title}.pdf`;
      if (kind === 'pdf') await saveFile(pdf, fileName);
      else await printPdf(pdf, fileName);
    } catch (error) {
      toast.show(t('docs.export.failed', { reason: errorText(t, error) }));
    } finally {
      setBusy(undefined);
    }
  };

  const editingPage = job.pages.find((p) => p.id === editing);
  const editingFile =
    editingPage?.source.kind === 'image' ? editingPage.source.fileName : undefined;
  const turnsOdd = (editingPage?.quarterTurns ?? 0) % 2 === 1;
  const canExport =
    job.pages.length > 0 && busy === undefined && current !== undefined && !('error' in current);

  return (
    <Screen
      title={t(`mode.${mode}.title`)}
      backLabel={t('nav.back')}
      onBack={() => {
        void editor.leave(() => {
          navigate('/');
        });
      }}
    >
      <div className="mx-auto grid max-w-5xl gap-4 pb-40 lg:grid-cols-2 lg:items-start">
        <div className="space-y-4">
          <p className="text-fg-muted">{t('docs.intro')}</p>
          <NamePanel
            name={state.project.name}
            onRename={(name) => {
              dispatch({ type: 'rename', name });
            }}
            onSaveNow={() => {
              void editor.saveNow();
            }}
            saveStatus={editor.saveStatus}
            canSave={editor.hasAnyImage}
            everSaved={editor.everSaved}
          />

          <Card className="space-y-3">
            <h2 className="font-bold">{t('docs.section.size')}</h2>
            <SelectField
              label={t('docs.template')}
              value={job.template}
              options={DOCUMENT_TEMPLATES.map((id) => ({
                value: id,
                label: t(`docTemplate.${id}`),
              }))}
              onChange={(value) => {
                const template = value as DocumentTemplate;
                setJob({ template, ...(template === 'a4' ? { marginMM: 0 } : {}) });
              }}
            />
            {job.template === 'custom' ? (
              <div className="grid grid-cols-2 gap-3">
                <NumberField
                  label={t('docs.customWidth')}
                  value={job.customWidthMM}
                  min={10}
                  max={420}
                  step={1}
                  fractionDigits={2}
                  onChange={(v) => {
                    setJob({ customWidthMM: v }, 'w');
                  }}
                />
                <NumberField
                  label={t('docs.customHeight')}
                  value={job.customHeightMM}
                  min={10}
                  max={420}
                  step={1}
                  fractionDigits={2}
                  onChange={(v) => {
                    setJob({ customHeightMM: v }, 'h');
                  }}
                />
              </div>
            ) : null}
            <p
              className="font-mono text-lg"
              dir="ltr"
            >{`${formatFixed(size.width, 2)} × ${formatFixed(size.height, 2)} mm`}</p>
            {ISO_7810.has(job.template) ? (
              <p className="text-sm text-fg-muted">{t('docs.sizeReference')}</p>
            ) : null}
            {isPassport(job.template) ? (
              <div className="flex items-center gap-4">
                <div
                  role="img"
                  aria-label={t('docs.diagramA11y')}
                  className={`flex shrink-0 gap-0.5 ${job.template === 'passportOpenPortrait' ? 'flex-col' : 'flex-row'}`}
                >
                  {Array.from({ length: job.template === 'passportData' ? 1 : 2 }, (_, i) => (
                    <span
                      key={i}
                      className="block h-12 w-16 rounded-md border border-accent bg-accent-soft"
                    />
                  ))}
                </div>
                <p className="text-sm text-fg-muted">{t('docs.passportNote')}</p>
              </div>
            ) : null}
            <Toggle
              label={t('docs.keepPdfSizes')}
              checked={job.originalPDFPages}
              onChange={(v) => {
                setJob({ originalPDFPages: v });
              }}
            />
            {job.originalPDFPages ? null : (
              <>
                <SelectField
                  label={t('docs.paper')}
                  value={paper}
                  options={PAPER_SIZE_IDS.map((id) => ({
                    value: id,
                    label: PAPER_SIZES[id].displayName,
                  }))}
                  onChange={(value) => {
                    dispatch({
                      type: 'updateSettings',
                      patch: { paperSize: value as PaperSizeOption },
                    });
                  }}
                />
                <Toggle
                  label={t('docs.landscape')}
                  checked={job.landscapePaper}
                  onChange={(v) => {
                    setJob({ landscapePaper: v });
                  }}
                />
                <div className="grid grid-cols-2 gap-3">
                  <NumberField
                    label={t('docs.margin')}
                    value={job.marginMM}
                    min={0}
                    max={40}
                    step={1}
                    fractionDigits={1}
                    onChange={(v) => {
                      setJob({ marginMM: v }, 'margin');
                    }}
                  />
                  <NumberField
                    label={t('docs.gap')}
                    value={job.gapMM}
                    min={0}
                    max={30}
                    step={1}
                    fractionDigits={1}
                    onChange={(v) => {
                      setJob({ gapMM: v }, 'gap');
                    }}
                  />
                </div>
              </>
            )}
            <NumberField
              label={t('docs.copies', { count: job.copies })}
              value={job.copies}
              min={1}
              max={200}
              step={1}
              fractionDigits={0}
              onChange={(v) => {
                setJob({ copies: Math.round(v) }, 'copies');
              }}
            />
            <Toggle
              label={t('docs.border')}
              checked={job.showBorder}
              onChange={(v) => {
                setJob({ showBorder: v });
              }}
            />
          </Card>

          <Card className="space-y-3">
            <h2 className="font-bold">{t('docs.section.files')}</h2>
            <div className="grid grid-cols-3 gap-2">
              <FileButton
                label={t('docs.addImages')}
                accept="image/*,application/pdf"
                multiple
                variant="primary"
                onFiles={(f) => {
                  if (!busy) void addImages(f);
                }}
              />
              <FileButton
                label={t('docs.importPdf')}
                accept="application/pdf,.pdf"
                variant="secondary"
                onFiles={(f) => {
                  if (!busy) void addPdf(f);
                }}
              />
              <FileButton
                label={t('docs.scan')}
                accept="image/*"
                capture="environment"
                variant="secondary"
                onFiles={(f) => {
                  if (!busy) void scan(f);
                }}
              />
            </div>
            {busy === 'import' ? <p role="status">{t('docs.preparing')}</p> : null}
            {job.pages.some((page) => page.source.kind === 'image' && !page.fillFrame) ? (
              <p className="text-sm text-fg-muted">{t('docs.fillFrame.hint')}</p>
            ) : null}
            <ol className="space-y-2">
              {job.pages.map((page, i) => (
                <li
                  key={page.id}
                  className="flex flex-wrap items-center gap-1 rounded-2xl border border-border p-2"
                >
                  <span className="flex-1 font-semibold">
                    {page.source.kind === 'pdf' ? 'PDF · ' : ''}
                    {t('docs.pageN', { n: i + 1 })}
                  </span>
                  {page.source.kind === 'image' ? (
                    <>
                      <IconButton
                        label={t('docs.crop') + ' · ' + t('docs.pageN', { n: i + 1 })}
                        onClick={() => {
                          void cropPage(page);
                        }}
                      >
                        <Icon d="M7 3v14h14M3 7h14v14" />
                      </IconButton>
                      <Toggle
                        label={t('docs.fillFrame')}
                        aria-label={t('docs.fillFrame') + ' · ' + t('docs.pageN', { n: i + 1 })}
                        checked={page.fillFrame}
                        onChange={(fillFrame) => {
                          setPages(
                            job.pages.map((p) => (p.id === page.id ? { ...p, fillFrame } : p)),
                          );
                        }}
                      />
                      <IconButton
                        label={t('docs.adjustCrop') + ' · ' + t('docs.pageN', { n: i + 1 })}
                        disabled={!page.fillFrame}
                        onClick={() => {
                          setEditing(page.id);
                        }}
                      >
                        <Icon d="M6 2v14a2 2 0 0 0 2 2h14M18 22V8a2 2 0 0 0-2-2H2" />
                      </IconButton>
                    </>
                  ) : null}
                  <IconButton
                    label={t('docs.rotate') + ' · ' + t('docs.pageN', { n: i + 1 })}
                    onClick={() => {
                      setPages(
                        job.pages.map((p) =>
                          p.id === page.id
                            ? { ...p, quarterTurns: ((p.quarterTurns + 1) % 4) as 0 | 1 | 2 | 3 }
                            : p,
                        ),
                      );
                    }}
                  >
                    <Icon d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5" />
                  </IconButton>
                  {i > 0 ? (
                    <IconButton
                      label={t('docs.moveUp') + ' · ' + t('docs.pageN', { n: i + 1 })}
                      onClick={() => {
                        const next = [...job.pages];
                        const [a, b] = [next[i - 1], next[i]];
                        if (a && b) [next[i - 1], next[i]] = [b, a];
                        setPages(next);
                      }}
                    >
                      <Icon d="M12 19V5m-6 6 6-6 6 6" />
                    </IconButton>
                  ) : null}
                  <IconButton
                    label={t('docs.remove') + ' · ' + t('docs.pageN', { n: i + 1 })}
                    onClick={() => {
                      setPages(job.pages.filter((p) => p.id !== page.id));
                    }}
                  >
                    <Icon d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
                  </IconButton>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <Card className="space-y-3 lg:sticky lg:top-4">
          <h2 className="font-bold">{t('docs.section.preview')}</h2>
          {job.pages.length === 0 ? (
            <p className="text-fg-muted">{t('docs.preview.empty')}</p>
          ) : current && 'error' in current ? (
            <p role="alert" className="text-warning">
              {current.error}
            </p>
          ) : current ? (
            <img
              src={previewUrl}
              alt={t('docs.preview.page', { n: shownPage + 1, total: pageCount })}
              className="mx-auto max-h-[480px] w-auto bg-white shadow-md ring-1 ring-border"
            />
          ) : (
            <p role="status">{t('docs.preparing')}</p>
          )}
          {pageCount > 1 ? (
            <div className="flex items-center justify-between gap-2">
              <Button
                variant="secondary"
                disabled={shownPage === 0}
                onClick={() => {
                  setPreviewPage(Math.max(0, shownPage - 1));
                }}
              >
                ‹
              </Button>
              <span>{t('docs.preview.page', { n: shownPage + 1, total: pageCount })}</span>
              <Button
                variant="secondary"
                disabled={shownPage >= pageCount - 1}
                onClick={() => {
                  setPreviewPage(Math.min(pageCount - 1, shownPage + 1));
                }}
              >
                ›
              </Button>
            </div>
          ) : null}
          <p className="text-sm text-fg-muted">{t('docs.preview.guide')}</p>
        </Card>
      </div>

      <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 border-t border-border bg-chrome p-3 backdrop-blur-md">
        <div className="mx-auto grid max-w-3xl grid-cols-2 gap-2">
          <Button variant="secondary" disabled={!canExport} onClick={() => void exportDoc('print')}>
            {t('common.print')}
          </Button>
          <Button disabled={!canExport} onClick={() => void exportDoc('pdf')}>
            {t('docs.exportPdf')}
          </Button>
        </div>
      </div>

      {outlining && outlineUrl && units ? (
        <QuadEditor
          open
          single
          title={t('docs.crop.title')}
          imageUrl={outlineUrl}
          widthMM={units.width}
          heightMM={units.height}
          boxes={[{ corners: units.corners, edited: !outlining.outline.detected }]}
          label={(labelKey, params) =>
            labelKey === 'status.box' || labelKey === 'status.none'
              ? t('docs.crop.status')
              : labelKey === 'status.corner'
                ? t('editor.scan.status.corner', params)
                : t(`scanned.edit.${labelKey}`, params)
          }
          onClose={closeOutline}
          onApply={([box]) => {
            if (box) applyOutline(box.corners);
            else closeOutline();
          }}
        />
      ) : null}
      <AdjustSheet
        key={editing ?? 'closed'}
        open={editingFile !== undefined}
        title={t('docs.adjustCrop')}
        fileName={editingFile}
        dims={editingFile === undefined ? undefined : editor.dims.get(editingFile)}
        aspect={turnsOdd ? size.height / size.width : size.width / size.height}
        placement={editingPage?.placement ?? DEFAULT_PLACEMENT}
        // Documents turn the frame itself (the aspect above), so the image is shown unturned in it.
        quarterTurns={0}
        onChange={(placement) => {
          setJob(
            { pages: job.pages.map((p) => (p.id === editing ? { ...p, placement } : p)) },
            `doc-placement:${editing ?? ''}`,
          );
        }}
        onClose={() => {
          setEditing(undefined);
        }}
      />
    </Screen>
  );
}
