import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'wouter';
import { useT } from '@/app/i18n';
import { markBusy } from '@/services/busy';
import type { MessageKey } from '@/app/i18n';
import { formatFixed } from '@/domain/format';
import { DocumentLayoutError } from '@/domain/documents/layout';
import { randomId } from '@/domain/ids';
import { DEFAULT_PLACEMENT } from '@/domain/models/cardImagePlacement';
import {
  DOCUMENT_TEMPLATES,
  documentJobSizeMM,
  createDocumentJob,
} from '@/domain/models/documentJob';
import type { DocumentJob, DocumentPage, DocumentTemplate } from '@/domain/models/documentJob';
import { PAPER_SIZES, PAPER_SIZE_IDS } from '@/domain/models/projectSettings';
import type { PaperSizeOption } from '@/domain/models/projectSettings';
import {
  MAX_IMPORTED_PDF_PAGES,
  exportDocumentPdf,
  renderPdfPage,
  validatePdf,
} from '@/services/pdf';
import { printPdf, saveFile } from '@/services/print';
import { storage } from '@/services/storage';
import { Button, Card, IconButton, NumberField, Screen, SelectField, Toggle, useToast } from '@/ui';
import { AdjustSheet } from './AdjustSheet';
import { FileButton } from './CardViews';
import { NamePanel } from './EditorPanels';
import { errorText } from './useProjectEditor';
import type { ProjectEditor } from './useProjectEditor';

const PRADO: Partial<Record<DocumentTemplate, string>> = {
  passportData: 'https://www.consilium.europa.eu/prado/en/IRQ-AO-04001/index.html',
  passportOpenPortrait: 'https://www.consilium.europa.eu/prado/en/IRQ-AO-04001/index.html',
  passportOpenLandscape: 'https://www.consilium.europa.eu/prado/en/IRQ-AO-04001/index.html',
  drivingLicense: 'https://www.consilium.europa.eu/prado/en/IRQ-FO-01001/index.html',
};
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
    | { url: string; count: number; pdf: Blob; key: string }
    | { error: string; key: string }
    | undefined
  >(undefined);
  const [editing, setEditing] = useState<string | undefined>(undefined);

  const job: DocumentJob = state?.project.documentJob ?? createDocumentJob('a4');
  const paper: PaperSizeOption = state?.project.settings.paperSize ?? 'a4';
  const title =
    state && state.project.name !== ''
      ? state.project.name
      : state
        ? t(`mode.${state.project.mode}.title`)
        : '';
  const key = useMemo(() => JSON.stringify([job, paper]), [job, paper]);

  // Preview = the real export, rasterised: exactly what will print, including every error.
  useEffect(() => {
    if (job.pages.length === 0) return;
    const run = new AbortController();
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const pdf = await exportDocumentPdf(job, paper, title, {
            loadBlob: (name) => storage().blobs.get(name),
            signal: run.signal,
          });
          const page = await renderPdfPage(pdf, previewPage);
          if (run.signal.aborted) return;
          setPreview((old) => {
            if (old && 'url' in old) URL.revokeObjectURL(old.url);
            return { url: URL.createObjectURL(page.png), count: page.pageCount, pdf, key };
          });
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
  }, [key, previewPage, job, paper, title, t]);

  if (!state) return null;
  const mode = state.project.mode;
  const size = documentJobSizeMM(job);
  const current = preview?.key === key ? preview : undefined;
  const pageCount = current && 'count' in current ? current.count : 0;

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
  const addImages = async (files: File[]) => {
    if (files.length > room) {
      toast.show(t('docs.limit.sourcePages'));
      return;
    }
    setBusy('import');
    try {
      const result = await editor.importFiles(files);
      if (result.storageFull) toast.show(t('appError.storageFull'));
      else if (result.failed > 0) toast.show(t('editor.import.failed', { count: result.failed }));
      if (result.images.length > 0) {
        setPages([
          ...job.pages,
          // A PDF can expand into more pages than the files counted against `room`.
          ...result.images
            .slice(0, room)
            .map((img) => newPage({ kind: 'image', fileName: img.fileName })),
        ]);
      }
    } finally {
      setBusy(undefined);
    }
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
      const wasEmpty = job.pages.length === 0;
      setJob({
        pages: [...job.pages, ...pages],
        ...(wasEmpty && mode === 'documents' ? { originalPDFPages: true } : {}),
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
      const pdf =
        current && 'pdf' in current
          ? current.pdf
          : await exportDocumentPdf(job, paper, title, {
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
        void editor.saveNow().then(() => {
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
            {PRADO[job.template] ? (
              <a
                href={PRADO[job.template]}
                target="_blank"
                rel="noopener noreferrer"
                className="focus-ring text-sm text-accent underline"
              >
                {t('docs.sizeReference')}
              </a>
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
                  if (!busy) void addImages(f);
                }}
              />
            </div>
            {busy === 'import' ? <p role="status">{t('docs.preparing')}</p> : null}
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
                      <Toggle
                        label={t('docs.fillFrame')}
                        checked={page.fillFrame}
                        onChange={(fillFrame) => {
                          setPages(
                            job.pages.map((p) => (p.id === page.id ? { ...p, fillFrame } : p)),
                          );
                        }}
                      />
                      <IconButton
                        label={t('docs.adjustCrop')}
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
                    label={t('docs.rotate')}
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
                      label={t('docs.moveUp')}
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
                    label={t('docs.remove')}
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
              src={current.url}
              alt={t('docs.preview.page', { n: previewPage + 1, total: pageCount })}
              className="mx-auto max-h-[480px] w-auto bg-white shadow-md ring-1 ring-border"
            />
          ) : (
            <p role="status">{t('docs.preparing')}</p>
          )}
          {pageCount > 1 ? (
            <div className="flex items-center justify-between gap-2">
              <Button
                variant="secondary"
                disabled={previewPage === 0}
                onClick={() => {
                  setPreviewPage((p) => Math.max(0, p - 1));
                }}
              >
                ‹
              </Button>
              <span>{t('docs.preview.page', { n: previewPage + 1, total: pageCount })}</span>
              <Button
                variant="secondary"
                disabled={previewPage >= pageCount - 1}
                onClick={() => {
                  setPreviewPage((p) => Math.min(pageCount - 1, p + 1));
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
