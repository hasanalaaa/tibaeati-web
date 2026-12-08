import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@/app/i18n';
import { markBusy } from '@/services/busy';
import { appErrorOf, appErrorMessage } from '@/domain/errors';
import type { GeneratedLayout } from '@/domain/layout/types';
import { buildLayout } from '@/domain/layout/engine';
import type { Message } from '@/domain/messages';
import { activeManualDuplex, activePrinter, printerColor } from '@/domain/models/printerState';
import type { PrintProject } from '@/domain/models/printProject';
import type { PrintColor } from '@/domain/printers/printColor';
import { clampedExportDPI } from '@/domain/models/projectSettings';
import { normalizeProject } from '@/domain/validation/normalize';
import { inspectPreflight } from '@/domain/preflight/preflight';
import { canExport, type PreflightReport } from '@/domain/preflight/types';
import { decodeImage, exportPagesPng, isLowGrade, probeImage } from '@/services/image';
import { exportProjectPdf } from '@/services/pdf';
import {
  pageImageFileName,
  pdfFileName,
  printPdf,
  saveFile,
  saveFiles,
  shareExportFiles,
  type ExportFile,
  type PrintOutcome,
  type SaveOutcome,
} from '@/services/print';
import { storage } from '@/services/storage';
import { buildImageFacts } from './imageFacts';
import { buildPageSequence, type PreviewPageInfo } from './pageSequence';
import { createPageRenderer, type RenderPage } from './renderPage';

const messageOf = (error: unknown) => {
  const known = appErrorOf(error);
  return known && appErrorMessage(known);
};

export interface PreviewData {
  readonly project: PrintProject;
  readonly layout: GeneratedLayout;
  readonly pages: readonly PreviewPageInfo[];
  readonly report: PreflightReport;
  readonly render: RenderPage;
  /** PRN-2: the active printer prints both sides by hand, so the two-file flow comes first. */
  readonly manualDuplex: boolean;
  /** COLOR: the active printer's tone and colour profile; absent = print the artwork as is. */
  readonly color?: PrintColor;
}

export type PreviewLoadState =
  | { readonly status: 'loading' }
  | { readonly status: 'notFound' }
  | { readonly status: 'error'; readonly message: Message | undefined }
  | { readonly status: 'ready'; readonly data: PreviewData };

/** `fronts` / `backs`: the two files of a manual-duplex export (OUT-DUPLEX). */
export type ExportKind = 'pdf' | 'png' | 'print' | 'share' | 'fronts' | 'backs';

export type ExportStatus =
  | { readonly phase: 'idle' }
  | {
      readonly phase: 'running';
      readonly kind: ExportKind;
      readonly done: number;
      readonly total: number;
    }
  | {
      readonly phase: 'done';
      readonly kind: ExportKind;
      readonly outcome: SaveOutcome | PrintOutcome | 'unsupported';
      readonly warning?: { readonly requested: number; readonly used: number };
    }
  | { readonly phase: 'cancelled' }
  | { readonly phase: 'error'; readonly message: Message | undefined; readonly detail: string };

export interface PreviewApi {
  readonly state: PreviewLoadState;
  readonly status: ExportStatus;
  /** True once an export exists that Share can hand to the share sheet. */
  readonly canShare: boolean;
  readonly exportPdf: () => Promise<void>;
  readonly exportPng: () => Promise<void>;
  readonly print: () => Promise<void>;
  readonly share: () => Promise<void>;
  /** Manual duplex: one PDF of every front, or of every back (reversed for face-up trays). */
  readonly exportSide: (side: 'fronts' | 'backs', reversed: boolean) => Promise<void>;
  readonly cancel: () => void;
}

/** Image size for preflight: header probe first, a real decode for formats the probe skips. */
async function measureImage(blob: Blob): Promise<{ width: number; height: number } | undefined> {
  const probed = await probeImage(blob).catch(() => undefined);
  if (probed) return probed;
  const bitmap = await decodeImage(blob);
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return size;
}

const loadBlob = (fileName: string): Promise<Blob | undefined> => storage().blobs.get(fileName);

const isAbort = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'AbortError';

/**
 * Everything the Preview screen needs: the project laid out exactly as the exporters will lay it
 * out, the preflight report, a page renderer, and export actions with progress and cancel.
 */
export function usePreview(projectId: string): PreviewApi {
  const t = useT();
  const untitled = useRef(t('project.untitled'));
  const [state, setState] = useState<PreviewLoadState>({ status: 'loading' });
  const [status, setStatus] = useState<ExportStatus>({ phase: 'idle' });
  const exporting = status.phase === 'running';
  useEffect(() => (exporting ? markBusy() : undefined), [exporting]);
  const [lastExport, setLastExport] = useState<readonly ExportFile[]>([]);
  const lastPdf = useRef<Blob | undefined>(undefined);
  const controller = useRef<AbortController | undefined>(undefined);

  useEffect(() => {
    const run = new AbortController();
    // A function, so the check is re-evaluated after each await (narrowing would freeze it).
    const stale = () => run.signal.aborted;
    void (async () => {
      try {
        const stored = await storage().projects.get(projectId);
        if (stale()) return;
        if (!stored) {
          setState({ status: 'notFound' });
          return;
        }
        const project = normalizeProject(stored, { untitledName: untitled.current });
        const layout = buildLayout(project);
        const images = await buildImageFacts(project, loadBlob, measureImage);
        if (stale()) return;
        // A broken printer doc must not block the preview; the default layout is the safe one.
        const printers = await storage()
          .printers.current()
          .catch(() => undefined);
        if (stale()) return;
        const manualDuplex = printers ? activeManualDuplex(printers) : false;
        const printer = printers && activePrinter(printers);
        const margins = printer?.printableMarginsMM;
        const color = printer && printerColor(printer, project.settings.paperSize);
        const preflightInput = margins ? { printableMarginsMM: margins } : {};
        const report = inspectPreflight(project, { images, now: new Date(), ...preflightInput });
        setState({
          status: 'ready',
          data: {
            project,
            layout,
            pages: buildPageSequence(layout),
            report,
            render: createPageRenderer(project, layout, loadBlob),
            manualDuplex,
            ...(color ? { color } : {}),
          },
        });
        // Grading decodes every image (seconds on a big project) and only adds a non-blocking
        // warning, so it runs after the preview is shown. `isLowGrade` never rejects.
        const graded = new Map(images);
        for (const [fileName, facts] of images) {
          const blob = await loadBlob(fileName).catch(() => undefined);
          if (stale()) return;
          if (blob && (await isLowGrade(fileName, blob))) {
            graded.set(fileName, { ...facts, lowGrade: true });
          }
        }
        if (stale()) return;
        const gradedReport = inspectPreflight(project, {
          images: graded,
          now: new Date(),
          ...preflightInput,
        });
        setState((prev) =>
          prev.status === 'ready'
            ? { status: 'ready', data: { ...prev.data, report: gradedReport } }
            : prev,
        );
      } catch (error) {
        if (!stale()) {
          setState({
            status: 'error',
            message: messageOf(error),
          });
        }
      }
    })();
    return () => {
      run.abort();
      controller.current?.abort();
    };
  }, [projectId]);

  const data = state.status === 'ready' ? state.data : undefined;

  const fail = useCallback((error: unknown): void => {
    if (isAbort(error)) {
      setStatus({ phase: 'cancelled' });
      return;
    }
    setStatus({
      phase: 'error',
      message: messageOf(error),
      detail: error instanceof Error ? error.message : String(error),
    });
  }, []);

  /** Swift `JournalStore.recordLastProject`: advisory, so a failed write never fails an export. */
  const journal = useCallback(async (project: PrintProject): Promise<void> => {
    try {
      await storage().journal.recordLastProject({
        id: project.id,
        name: project.name,
        updatedAt: project.updatedAt,
      });
    } catch (error) {
      console.warn('journal write failed', error);
    }
  }, []);

  const begin = useCallback((kind: ExportKind, total: number): AbortSignal => {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    setStatus({ phase: 'running', kind, done: 0, total });
    return next.signal;
  }, []);

  const makePdf = useCallback(
    async (kind: ExportKind, current: PreviewData): Promise<Blob> => {
      const signal = begin(kind, current.pages.length);
      const blob = await exportProjectPdf(current.project, current.layout, {
        loadBlob,
        signal,
        ...(current.color ? { color: current.color } : {}),
        onProgress: (done, total) => {
          setStatus({ phase: 'running', kind, done, total });
        },
      });
      lastPdf.current = blob;
      setLastExport([{ blob, fileName: pdfFileName(current.project.name) }]);
      return blob;
    },
    [begin],
  );

  const exportPdf = useCallback(async () => {
    if (!data || !canExport(data.report)) return;
    try {
      const blob = await makePdf('pdf', data);
      const outcome = await saveFile(blob, pdfFileName(data.project.name));
      await journal(data.project);
      setStatus({ phase: 'done', kind: 'pdf', outcome });
    } catch (error) {
      fail(error);
    }
  }, [data, fail, journal, makePdf]);

  const exportPng = useCallback(async () => {
    if (!data || !canExport(data.report)) return;
    const { project, layout } = data;
    try {
      const signal = begin('png', data.pages.length);
      const result = await exportPagesPng(
        project,
        layout,
        {
          loadBlob,
          signal,
          ...(data.color ? { color: data.color } : {}),
          onProgress: (done, total) => {
            setStatus({ phase: 'running', kind: 'png', done, total });
          },
        },
        clampedExportDPI(project.settings),
      );
      const files = result.pages.map((blob, index) => ({
        blob,
        fileName: pageImageFileName(project.name, index),
      }));
      setLastExport(files);
      const outcome = await saveFiles(files, project.name);
      await journal(project);
      setStatus({
        phase: 'done',
        kind: 'png',
        outcome,
        ...(result.warning ? { warning: result.warning.params } : {}),
      });
    } catch (error) {
      fail(error);
    }
  }, [begin, data, fail, journal]);

  const print = useCallback(async () => {
    if (!data || !canExport(data.report)) return;
    try {
      // A cached PDF keeps the share sheet / pop-up inside the tap that asked for it.
      const blob = lastPdf.current ?? (await makePdf('print', data));
      const outcome = await printPdf(blob, pdfFileName(data.project.name));
      await journal(data.project);
      setStatus({ phase: 'done', kind: 'print', outcome });
    } catch (error) {
      fail(error);
    }
  }, [data, fail, journal, makePdf]);

  const share = useCallback(async () => {
    if (!data || lastExport.length === 0) return;
    try {
      const outcome = await shareExportFiles(lastExport, data.project.name);
      setStatus({ phase: 'done', kind: 'share', outcome });
    } catch (error) {
      fail(error);
    }
  }, [data, fail, lastExport]);

  const exportSide = useCallback(
    async (side: 'fronts' | 'backs', reversed: boolean) => {
      if (!data || !canExport(data.report)) return;
      try {
        const signal = begin(side, data.pages.length / 2);
        const blob = await exportProjectPdf(
          data.project,
          data.layout,
          {
            loadBlob,
            signal,
            ...(data.color ? { color: data.color } : {}),
            onProgress: (done, total) => {
              setStatus({ phase: 'running', kind: side, done, total });
            },
          },
          side === 'fronts' ? 'fronts' : reversed ? 'backsReversed' : 'backs',
        );
        const fileName = pdfFileName(`${data.project.name}-${side}`);
        setLastExport([{ blob, fileName }]);
        const outcome = await saveFile(blob, fileName);
        await journal(data.project);
        setStatus({ phase: 'done', kind: side, outcome });
      } catch (error) {
        fail(error);
      }
    },
    [begin, data, fail, journal],
  );

  const cancel = useCallback(() => {
    controller.current?.abort();
  }, []);

  return useMemo(
    () => ({
      state,
      status,
      canShare: lastExport.length > 0,
      exportPdf,
      exportPng,
      print,
      share,
      exportSide,
      cancel,
    }),
    [state, status, lastExport.length, exportPdf, exportPng, print, share, exportSide, cancel],
  );
}
