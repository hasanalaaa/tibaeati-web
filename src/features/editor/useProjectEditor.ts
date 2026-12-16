import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import type { Autosaver } from '@/services/storage';
import { useT } from '@/app/i18n';
import { useToast } from '@/ui';
import { markBusy } from '@/services/busy';
import { recordError } from '@/services/diag';
import type { Translate } from '@/app/i18n';
import { appErrorOf, appErrorMessage } from '@/domain/errors';
import { randomId } from '@/domain/ids';
import { cardHasAnyImage } from '@/domain/models/cardEntry';
import { projectImageFileNames } from '@/domain/models/printProject';
import type { PrintProject } from '@/domain/models/printProject';
import { inspectPreflight } from '@/domain/preflight/preflight';
import { sha256Hex } from '@/lib/bytes';
import type { ImageFacts } from '@/domain/preflight/preflight';
import { decodeImage, fitStoredImage, isLowGrade, probeImage } from '@/services/image';
import { isPdfFile, pdfPagesAsImages } from '@/services/scan';
import {
  AUTOSAVE_DELAY_MS,
  EDITOR_LOCK,
  createAutosaver,
  flushOnPageHide,
  storage,
} from '@/services/storage';
import { visibleCards } from './model/bulk';
import type { ImportedImage } from './model/bulk';
import {
  applyStoredPrinter,
  createDraft,
  pendingCalibration,
  selectedProfileId,
} from './model/draft';
import type { PrinterState } from '@/domain/models/printerState';
import type { ProjectMode } from '@/domain/modes';
import { editorReducer, initialEditorState } from './model/editorState';
import type { EditorAction, EditorState } from './model/editorState';
import type { ImageDims } from './model/placementMath';
import { DEFAULT_PRINTER_PROFILE_ID } from '@/domain/printers/profiles';
import type { PrinterProfileId } from '@/domain/printers/profiles';

export type EditorSource =
  | { readonly kind: 'project'; readonly id: string }
  | { readonly kind: 'draft'; readonly mode: ProjectMode };

export type SaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

/** ProjectEditorViewModel bulk picker limit (PhotosPicker maxSelectionCount 60). */
export const MAX_PICKED_IMAGES = 60;

export interface ImportResult {
  readonly images: readonly ImportedImage[];
  readonly truncated: boolean;
  readonly failed: number;
  readonly duplicates: number;
  /** The disk filled up mid-batch; nothing from the batch was kept. */
  readonly storageFull: boolean;
}

const reduce = (state: EditorState | undefined, action: EditorAction): EditorState | undefined =>
  action.type === 'load'
    ? initialEditorState(action.project)
    : state && editorReducer(state, action);

/** ProjectEditorViewModel.hasAnySelectedImage, for every mode. */
export function projectHasContent(project: PrintProject): boolean {
  return (
    visibleCards(project).some(cardHasAnyImage) ||
    project.personalPhoto?.imageFileName !== undefined ||
    (project.documentJob?.pages.length ?? 0) > 0
  );
}

export function errorText(t: Translate, error: unknown): string {
  const known = appErrorOf(error);
  return known ? t(appErrorMessage(known)) : t('appError.writeFailed');
}

/** Pixel size after EXIF orientation; HEIC and other formats fall back to a real decode. */
async function measure(blob: Blob): Promise<ImageDims | undefined> {
  const probed = await probeImage(blob).catch(() => undefined);
  // HEIC is measured by decoding: only a browser that can decode it may store it.
  if (probed && probed.format !== 'heif') return { width: probed.width, height: probed.height };
  const bitmap = await decodeImage(blob).catch(() => undefined);
  if (!bitmap) return undefined;
  const dims = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return dims;
}

const mimeOf = (file: File): string => {
  if (file.type !== '') return file.type;
  const ext = file.name.split('.').pop()?.toLowerCase();
  return ext === 'heic' || ext === 'heif'
    ? 'image/heic'
    : `image/${ext === 'jpg' ? 'jpeg' : (ext ?? '')}`;
};

export function useProjectEditor(source: EditorSource) {
  const t = useT();
  const toast = useToast();
  const [editor, dispatch] = useReducer(reduce, undefined);
  const [status, setStatus] = useState<'loading' | 'ready' | 'notFound'>('loading');
  const [profileId, setProfileId] = useState<PrinterProfileId>(DEFAULT_PRINTER_PROFILE_ID);
  const [printers, setPrinters] = useState<PrinterState | undefined>(undefined);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<Date | undefined>(undefined);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);
  const [dims, setDims] = useState<ReadonlyMap<string, ImageDims>>(new Map());
  const [lowGrades, setLowGrades] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [digests, setDigests] = useState<ReadonlyMap<string, string>>(new Map());
  const graded = useRef(new Set<string>());
  const everSaved = useRef(false);
  const [everSavedState, setEverSavedState] = useState(false);
  const baseline = useRef<PrintProject | null>(null);
  /** Set after a Back press that found the save failing; the next Back leaves anyway. */
  const leaveArmed = useRef(false);
  const savedRevision = useRef(0);
  const editorRef = useRef(editor);
  useLayoutEffect(() => {
    editorRef.current = editor;
  });
  const saverRef = useRef<Autosaver<{ project: PrintProject; revision: number }> | undefined>(
    undefined,
  );

  const sourceKey = source.kind === 'project' ? source.id : `draft:${source.mode}`;

  // Load or create.
  useEffect(() => {
    const run = new AbortController();
    const stale = () => run.signal.aborted;
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const ready = new Promise<void>((resolve, reject) => {
      const locks = (navigator as Partial<Navigator>).locks;
      if (!locks) {
        resolve();
        return;
      }
      void locks
        .request(EDITOR_LOCK, { mode: 'shared' }, () => {
          resolve();
          return held;
        })
        .catch(reject);
    });
    void (async () => {
      await ready;
      if (stale()) return;
      const store = storage();
      const printers = await store.printers.current();
      setProfileId(selectedProfileId(printers));
      setPrinters(printers);
      let project: PrintProject | undefined;
      if (source.kind === 'project') {
        const stored = await store.projects.get(source.id).catch(() => undefined);
        if (stale()) return;
        if (!stored) {
          setStatus('notFound');
          return;
        }
        everSaved.current = true;
        setEverSavedState(true);
        setLastSavedAt(new Date(stored.updatedAt));
        baseline.current = stored;
        project = applyStoredPrinter(stored, printers);
      } else {
        baseline.current = null;
        everSaved.current = false;
        project = createDraft(source.mode, printers, new Date(), randomId);
      }
      if (stale()) return;
      savedRevision.current = 0;
      dispatch({ type: 'load', project });
      setStatus('ready');
      const sizes = new Map<string, ImageDims>();
      for (const fileName of new Set(projectImageFileNames(project))) {
        const blob = await store.blobs.get(fileName).catch(() => undefined);
        const size = blob && (await measure(blob));
        if (size) sizes.set(fileName, size);
      }
      // QA-E3: merge, so sizes of images imported while this loop ran are kept.
      if (!stale()) setDims((prev) => new Map([...sizes, ...prev]));
    })().catch(() => {
      if (!stale()) setStatus('notFound');
    });
    return () => {
      run.abort();
      const saver = saverRef.current;
      if (saver) void saver.flush().then(release, release);
      else release();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when the source changes
  }, [sourceKey]);

  const defaultName = useCallback(
    (project: PrintProject) => {
      const when = new Intl.DateTimeFormat(`${document.documentElement.lang || 'ar'}-u-nu-latn`, {
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(new Date(project.createdAt));
      return t('editor.defaultName', { mode: t(`mode.${project.mode}.title`), dateTime: when });
    },
    [t],
  );

  // One saver for the editor's lifetime; writes are chained so an older save never wins.
  useEffect(() => {
    // The first save of a session keeps the record as it was before it, so "restore previous
    // version" can always undo this session; later autosaves do not fill the 5-version history.
    let sessionSnapshotTaken = false;
    let active = true;
    const originalHash = window.location.hash;
    let sessionBase: PrintProject | null | undefined;
    let fork: { from: string; name: string } | undefined;
    const saver = createAutosaver<{ project: PrintProject; revision: number }>(
      async ({ project, revision }) => {
        setSaveStatus('saving');
        const named =
          project.name.trim() === '' ? { ...project, name: defaultName(project) } : project;
        try {
          const base = sessionBase === undefined ? baseline.current : sessionBase;
          const target = base?.id ?? named.id;
          const next = {
            ...named,
            id: target,
            name: named.id !== target && named.name === fork?.from ? fork.name : named.name,
          };
          const saved = await storage().projects.save(next, {
            session: { base, copySuffix: t('library.copySuffix') },
            untitledName: t('project.untitled'),
            snapshot: !sessionSnapshotTaken,
          });
          sessionBase = saved;
          const copied = saved.id !== target;
          if (copied) {
            fork = { from: named.name, name: saved.name };
            toast.show(t('editor.save.conflictCopy'));
          }
          if (!active) return;
          baseline.current = saved;
          if (copied)
            dispatch({ type: 'fork', id: saved.id, from: project.name, name: saved.name });
          sessionSnapshotTaken = true;
          leaveArmed.current = false;
          const firstSave = !everSaved.current;
          everSaved.current = true;
          setEverSavedState(true);
          savedRevision.current = Math.max(savedRevision.current, revision);
          setLastSavedAt(new Date(saved.updatedAt));
          if (named !== project) dispatch({ type: 'rename', name: named.name, silent: true });
          setSaveStatus(editorRef.current?.revision === revision ? 'saved' : 'pending');
          // replaceState fires no hashchange, so the router does not remount the editor;
          // a reload then opens the saved project instead of a fresh draft.
          if (
            (firstSave && window.location.hash === originalHash) ||
            (copied && window.location.hash === '#/project/' + target)
          )
            window.history.replaceState(window.history.state, '', `#/project/${saved.id}`);
        } catch (error) {
          recordError(`save:${appErrorOf(error)?.code ?? 'unknown'}`);
          setSaveStatus('error');
          setErrorMessage(errorText(t, error));
          throw error;
        }
      },
      AUTOSAVE_DELAY_MS,
    );
    saverRef.current = saver;
    const detach = flushOnPageHide(saver);
    return () => {
      active = false;
      detach();
      // The editor is gone, so its status line is too: say it where the user now is.
      void saver.flush().catch(() => {
        toast.show(t('editor.save.lostOnLeave'));
      });
      if (saverRef.current === saver) saverRef.current = undefined;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one saver per source
  }, [sourceKey]);

  const hasAnyImage = editor ? projectHasContent(editor.project) : false;

  // Closing the tab mid-save or after a failed save would lose the edits: ask first.
  const unsaved = saveStatus === 'pending' || saveStatus === 'saving' || saveStatus === 'error';
  useEffect(() => (unsaved ? markBusy() : undefined), [unsaved]);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
    };
  }, [unsaved]);

  // ProjectEditorViewModel.scheduleAutosave: an untouched draft never reaches the library.
  useEffect(() => {
    if (!editor || editor.revision === savedRevision.current) return;
    if (!hasAnyImage && !everSaved.current) return;
    setSaveStatus('pending');
    saverRef.current?.schedule({ project: editor.project, revision: editor.revision });
  }, [editor, hasAnyImage]);

  const flushForNavigation = useCallback(async () => {
    const current = editorRef.current;
    if (!current) return;
    const saver = saverRef.current;
    if (!saver) return;
    if (!everSaved.current && !projectHasContent(current.project)) return current.project.id;
    if (current.revision !== savedRevision.current || !everSaved.current) {
      saver.schedule({ project: current.project, revision: current.revision });
    }
    try {
      await saver.flush();
      if (editorRef.current?.revision !== savedRevision.current) return;
      return baseline.current?.id;
    } catch {
      return;
    }
  }, []);
  const saveNow = useCallback(async () => {
    await flushForNavigation();
  }, [flushForNavigation]);

  /** The side's file as the editor holds it now, not as of the last render. */
  const currentImage = useCallback((id: string, side: 'front' | 'back') => {
    const card = editorRef.current?.project.cards.find((c) => c.id === id);
    return side === 'front' ? card?.frontImageFileName : card?.backImageFileName;
  }, []);

  // A failed save must not trap the user: the first Back after a failure says so and stays,
  // the next one leaves (the unmount flush then reports what was lost).
  const leave = useCallback(
    async (go: () => void) => {
      if (!editorRef.current || !saverRef.current) {
        go();
        return;
      }
      // An edit that lands mid-flush makes the first pass come back empty; one retry covers it.
      const id = (await flushForNavigation()) ?? (await flushForNavigation());
      if (id || leaveArmed.current) {
        leaveArmed.current = false;
        go();
        return;
      }
      leaveArmed.current = true;
      toast.show(t('editor.save.backFailed'));
    },
    [flushForNavigation, t, toast],
  );

  const importBatch = useCallback(
    async (files: readonly File[], limit = MAX_PICKED_IMAGES): Promise<ImportResult> => {
      const store = storage();
      const seen = new Set<string>();
      const images: ImportedImage[] = [];
      let truncated = false;
      let failed = 0;
      let duplicates = 0;
      const added = new Map<string, ImageDims>();
      // A scanned PDF stands in for its pages: each becomes a lossless PNG at the scan's dpi.
      const expanded: File[] = [];
      for (const file of files) {
        if (expanded.length >= limit) {
          truncated = true;
          break;
        }
        if (!isPdfFile(file)) {
          expanded.push(file);
          continue;
        }
        try {
          const pdf = await pdfPagesAsImages(file, limit - expanded.length);
          expanded.push(...pdf.files);
          truncated ||= pdf.truncated;
        } catch {
          failed += 1;
        }
      }
      for (const file of expanded.slice(0, limit)) {
        try {
          // SHA-256 of the bytes: the cheap form of Swift's pixel-hash dedupe (docs/parity/S3 §4.2).
          const hash = await sha256Hex(file);
          if (seen.has(hash)) {
            duplicates += 1;
            continue;
          }
          seen.add(hash);
          const size = await measure(file);
          if (!size) {
            failed += 1;
            continue;
          }
          const fitted = await fitStoredImage(file, size);
          const fileName = await store.blobs.put(fitted?.blob ?? file, {
            mimeType: fitted?.blob.type ?? mimeOf(file),
          });
          added.set(fileName, fitted?.size ?? size);
          images.push({ fileName, ...(fitted?.size ?? size) });
        } catch (error) {
          if (appErrorOf(error)?.code === 'storageFull') {
            // Half a batch would leave the user guessing which files made it; keep none.
            await Promise.allSettled([...added.keys()].map((name) => store.blobs.delete(name)));
            return {
              images: [],
              truncated,
              failed: expanded.length,
              duplicates: 0,
              storageFull: true,
            };
          }
          failed += 1;
        }
      }
      if (added.size > 0) setDims((prev) => new Map([...prev, ...added]));
      return { images, truncated, failed, duplicates, storageFull: false };
    },
    [],
  );

  /** `limit` caps the images kept, PDF pages included; a one-side pick passes 1. */
  const importFiles = useCallback(
    (files: readonly File[], limit = MAX_PICKED_IMAGES) => {
      const done = markBusy();
      return importBatch(files, limit).finally(done);
    },
    [importBatch],
  );

  // Grade each image once, off the main thread; the warning appears when the grade arrives.
  useEffect(() => {
    for (const fileName of dims.keys()) {
      if (graded.current.has(fileName)) continue;
      graded.current.add(fileName);
      const blob = storage().blobs.get(fileName);
      void blob
        .then((b) => (b ? isLowGrade(fileName, b) : false))
        .catch(() => false)
        .then((low) => {
          setLowGrades((prev) => new Map(prev).set(fileName, low));
        });
      // Advisory only (same-image rule): an unreadable blob just has no digest.
      void blob
        .then((b) => b && sha256Hex(b))
        .then(
          (digest) => {
            if (digest) setDigests((prev) => new Map(prev).set(fileName, digest));
          },
          () => undefined,
        );
    }
  }, [dims]);

  const preflight = useMemo(() => {
    if (!editor) return undefined;
    const images = new Map<string, ImageFacts>();
    for (const [fileName, size] of dims) {
      const digest = digests.get(fileName);
      images.set(fileName, {
        pixelWidth: size.width,
        pixelHeight: size.height,
        lowGrade: lowGrades.get(fileName) === true,
        ...(digest ? { digest } : {}),
      });
    }
    return inspectPreflight(editor.project, { images, now: new Date() });
  }, [editor, dims, lowGrades, digests]);

  return {
    status,
    profileId,
    editor,
    dispatch,
    saveStatus,
    lastSavedAt,
    hasAnyImage,
    everSaved: everSavedState,
    errorMessage,
    setErrorMessage,
    dims,
    preflight,
    calibrationUpdate:
      editor && printers ? pendingCalibration(editor.project, printers) : undefined,
    importFiles,
    currentImage,
    saveNow,
    flushForNavigation,
    leave,
    rememberDims: (fileName: string, size: ImageDims) => {
      setDims((prev) => new Map(prev).set(fileName, size));
    },
  };
}

export type ProjectEditor = ReturnType<typeof useProjectEditor>;
