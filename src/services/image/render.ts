import type { ImageFit } from '@/domain/calibration/sheetPrimitives';
import { DomainError, type AppError } from '@/domain/errors';
import type { Size } from '@/domain/geometry';
import {
  executeRaster,
  executeText,
  type RasterJob,
  type RasterResult,
  type TextRaster,
  type TextStyle,
} from './canvasOps';
import { EXPORT_JPEG_QUALITY } from './placement';
import { executeScan, type DocOutline, type ScanJob, type ScanResult } from './scanOps';
import type { PrintColor } from '@/domain/printers/printColor';
import type { Quad } from '@/domain/scan/perspective';
import type { DetectedCard } from '@/domain/scan/cards';
import type { EnhanceOptions } from '@/domain/scan/enhance';
import type { QualityMetrics } from '@/domain/scan/metrics';
import {
  CaptureError,
  type SideCapture,
  type SideMeasurement,
} from '@/domain/calibration/paperMarks';
import type { MarkLayout } from '@/domain/calibration/marks';
import { warrantsPreflightWarning, type ScanQualityReport } from '@/domain/scan/quality';

export type { RasterFormat, RasterJob, RasterResult, TextRaster, TextStyle } from './canvasOps';

export type WorkerRequest =
  | { readonly id: number; readonly kind: 'raster'; readonly job: RasterJob }
  | {
      readonly id: number;
      readonly kind: 'text';
      readonly text: string;
      readonly style: TextStyle;
    }
  | { readonly id: number; readonly kind: 'scan'; readonly job: ScanJob };

type Result = RasterResult | TextRaster | ScanResult;

export type WorkerResponse =
  | { readonly id: number; readonly ok: true; readonly result: Result }
  | {
      readonly id: number;
      readonly ok: false;
      readonly unsupported: boolean;
      readonly message: string;
      readonly error?: AppError;
    };

type Body =
  | { readonly kind: 'raster'; readonly job: RasterJob }
  | {
      readonly kind: 'text';
      readonly text: string;
      readonly style: TextStyle;
    }
  | { readonly kind: 'scan'; readonly job: ScanJob };

const execute = (body: Body): Promise<Result> =>
  body.kind === 'raster'
    ? executeRaster(body.job)
    : body.kind === 'text'
      ? executeText(body.text, body.style)
      : executeScan(body.job);

/** undefined: not tried yet; null: unavailable, render on the main thread. */
let worker: Worker | null | undefined;
let nextId = 1;
const pending = new Map<number, (response: WorkerResponse | 'fallback') => void>();
let peakCanvasPixels = 0;
let jobCount = 0;

function disableWorker(): void {
  worker?.terminate();
  worker = null;
  for (const settle of pending.values()) settle('fallback');
  pending.clear();
}

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  const supported =
    typeof Worker !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof createImageBitmap === 'function';
  if (!supported) return (worker = null);
  try {
    const created = new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module' });
    created.addEventListener('message', (event: MessageEvent<WorkerResponse>) => {
      const settle = pending.get(event.data.id);
      pending.delete(event.data.id);
      settle?.(event.data);
    });
    created.addEventListener('error', disableWorker);
    worker = created;
  } catch {
    worker = null;
  }
  return worker;
}

function viaWorker(body: Body): Promise<WorkerResponse | 'fallback'> {
  const w = getWorker();
  if (!w) return Promise.resolve('fallback');
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    w.postMessage({ ...body, id } satisfies WorkerRequest);
  });
}

async function run(body: Body): Promise<Result> {
  const response = await viaWorker(body);
  if (response === 'fallback' || (!response.ok && response.unsupported)) {
    if (response !== 'fallback') disableWorker();
    return execute(body);
  }
  if (response.ok) return response.result;
  throw response.error ? new DomainError(response.error) : new Error(response.message);
}

/** `interactive` (what the user waits for) always runs before `bulk` (background grading). */
export type Lane = 'interactive' | 'bulk';

export interface JobOptions {
  readonly lane?: Lane;
  /** Aborting drops a queued job; a running one is stopped by replacing the worker. */
  readonly signal?: AbortSignal;
}

interface QueuedJob {
  readonly body: Body;
  readonly signal: AbortSignal | undefined;
  readonly resolve: (result: Result) => void;
  readonly reject: (error: unknown) => void;
}

const lanes: Record<Lane, QueuedJob[]> = { interactive: [], bulk: [] };
let running: QueuedJob | undefined;

const aborted = (signal: AbortSignal): Error =>
  signal.reason instanceof Error
    ? signal.reason
    : new DOMException('The job was cancelled.', 'AbortError');

function cancel(job: QueuedJob, lane: Lane): void {
  const index = lanes[lane].indexOf(job);
  if (index >= 0) {
    lanes[lane].splice(index, 1);
  } else if (running === job && worker instanceof Worker) {
    // A synchronous loop in the worker cannot be interrupted: replace the worker instead.
    worker.terminate();
    worker = undefined;
    pending.clear();
    running = undefined;
    queueMicrotask(pump);
  } else if (running !== job) {
    return; // already finished
  }
  // On the main-thread fallback the job runs to its end; only its result is dropped.
  if (job.signal) job.reject(aborted(job.signal));
}

/** Jobs run one at a time, so at most one decoded image and one canvas are alive. */
function pump(): void {
  if (running) return;
  const job = lanes.interactive.shift() ?? lanes.bulk.shift();
  if (!job) return;
  running = job;
  void run(job.body)
    .then(job.resolve, job.reject)
    .finally(() => {
      if (running !== job) return; // cancelled: the next job already started
      running = undefined;
      pump();
    });
}

function enqueue<T extends Result>(body: Body, options: JobOptions = {}): Promise<T> {
  const { lane = 'interactive', signal } = options;
  if (signal?.aborted) return Promise.reject(aborted(signal));
  const result = new Promise<Result>((resolve, reject) => {
    const job: QueuedJob = { body, signal, resolve, reject };
    lanes[lane].push(job);
    signal?.addEventListener(
      'abort',
      () => {
        cancel(job, lane);
      },
      { once: true },
    );
    pump();
  });
  return result.then((value) => {
    jobCount += 1;
    if (typeof value === 'object' && 'pixelWidth' in value) {
      peakCanvasPixels = Math.max(peakCanvasPixels, value.pixelWidth * value.pixelHeight);
    }
    return value as T;
  });
}

/**
 * Renders primitives to an image. Uses a Worker with OffscreenCanvas when available and falls back
 * to a main-thread canvas otherwise; callers cannot tell which ran.
 */
export function renderRaster(job: RasterJob, options?: JobOptions): Promise<RasterResult> {
  return enqueue<RasterResult>({ kind: 'raster', job }, options);
}

export interface ImageContentRequest {
  readonly source: Blob;
  readonly fit: ImageFit;
  /** Slot size in points; the output covers exactly this rectangle. */
  readonly sizePt: Size;
  readonly dpi: number;
  /** PNG instead of JPEG (quality 0.96). */
  readonly lossless?: boolean;
  readonly color?: PrintColor;
}

/** One slot's artwork (placement, rotation and clipping applied) on a white background. */
export function renderImageContent(
  request: ImageContentRequest,
  options?: JobOptions,
): Promise<RasterResult> {
  const rect = { x: 0, y: 0, width: request.sizePt.width, height: request.sizePt.height };
  return renderRaster(
    {
      widthPt: rect.width,
      heightPt: rect.height,
      dpi: request.dpi,
      ops: [
        {
          kind: 'image',
          source: 'content',
          rect,
          fit: request.fit,
          mirrorX: false,
          mirrorY: false,
        },
      ],
      sources: { content: request.source },
      format: request.lossless ? 'image/png' : 'image/jpeg',
      quality: EXPORT_JPEG_QUALITY,
      ...(request.color ? { color: request.color } : {}),
    },
    options,
  );
}

/** Shaped text as a transparent PNG with its box size in points. */
export function textToPng(
  text: string,
  style: TextStyle,
  options?: JobOptions,
): Promise<TextRaster> {
  return enqueue<TextRaster>({ kind: 'text', text, style }, options);
}

/** Diagnostics for the verification script: largest canvas used so far and job count. */
export function rasterStats(): { readonly peakCanvasPixels: number; readonly jobs: number } {
  return { peakCanvasPixels, jobs: jobCount };
}

/** Decodes a photo of a printed test sheet and finds its reference frame (luma grid ≤ `maxSide`). */
/** CAL-2 / VER-2: one photographed side's marks in paper millimetres. Throws `CaptureError`. */
export async function measureSheetSide(
  blob: Blob,
  paper: Size,
  layout: MarkLayout,
): Promise<SideMeasurement> {
  const result = await enqueue<SideCapture>({
    kind: 'scan',
    job: { kind: 'marks', blob, paper, layout },
  });
  if ('failure' in result) throw new CaptureError(result.failure);
  return result.side;
}

/** Sharpness / exposure / edge grade of an image (ScanAnalysisService.analyze). */
export function scanQuality(blob: Blob, options?: JobOptions): Promise<ScanQualityReport> {
  return enqueue<ScanQualityReport>({ kind: 'scan', job: { kind: 'quality', blob } }, options);
}

/** The chosen enhancement steps as a new JPEG; the original is never touched. */
export function enhanceImage(
  blob: Blob,
  enhance: EnhanceOptions,
  options?: JobOptions,
): Promise<Blob> {
  return enqueue<Blob>({ kind: 'scan', job: { kind: 'enhance', blob, options: enhance } }, options);
}

/** quality@2 metrics of a card picture (plan §5.3). */
export function qualityMetrics(blob: Blob, cardLongSideMM: number): Promise<QualityMetrics> {
  return enqueue<QualityMetrics>({ kind: 'scan', job: { kind: 'metrics', blob, cardLongSideMM } });
}

/** Cards lying on a scanned page (`pxPerMM` = the overview's resolution), in reading order. */
export function findCards(overview: Blob, pxPerMM: number): Promise<readonly DetectedCard[]> {
  return enqueue<readonly DetectedCard[]>({
    kind: 'scan',
    job: { kind: 'cards', blob: overview, pxPerMM },
  });
}

/** A deskewed card as a lossless PNG, resampled once with Lanczos-3 (plan §5.1-6). */
export function warpCard(job: Omit<Extract<ScanJob, { kind: 'warp' }>, 'kind'>): Promise<Blob> {
  return enqueue<Blob>({ kind: 'scan', job: { kind: 'warp', ...job } });
}

/** DOCSCAN: where the card lies in a photo (an inset starting box when unsure). */
export function findDocument(blob: Blob, aspect: number): Promise<DocOutline> {
  return enqueue<DocOutline>({ kind: 'scan', job: { kind: 'docQuad', blob, aspect } });
}

/**
 * DOCSCAN: the card inside `quad` flattened to the template's size, as a lossless PNG. Without a
 * card (DOCS-2) the outline keeps its own aspect: a free crop that also straightens.
 */
export function flattenDocument(
  blob: Blob,
  quad: Quad,
  card?: { readonly longMM: number; readonly shortMM: number },
): Promise<Blob> {
  return enqueue<Blob>({
    kind: 'scan',
    job: { kind: 'docWarp', blob, quad, ...(card ? { card } : {}) },
  });
}

/** Stored images are immutable, so the grade is cached per file name (Swift caps 400 entries). */
const lowGradeCache = new Map<string, Promise<boolean>>();
const LOW_GRADE_CACHE_LIMIT = 400;

/** Preflight `lowGrade` for a stored image; failures count as "not low grade" (never block). */
export function isLowGrade(fileName: string, blob: Blob): Promise<boolean> {
  const hit = lowGradeCache.get(fileName);
  if (hit) return hit;
  if (lowGradeCache.size >= LOW_GRADE_CACHE_LIMIT) {
    const oldest = lowGradeCache.keys().next().value;
    if (oldest !== undefined) lowGradeCache.delete(oldest);
  }
  // Background grading must never delay an export or a preview the user is waiting for.
  const grade = scanQuality(blob, { lane: 'bulk' }).then(warrantsPreflightWarning, () => false);
  lowGradeCache.set(fileName, grade);
  return grade;
}
