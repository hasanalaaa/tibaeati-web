import { useEffect, useState } from 'react';
import type { PointerEvent } from 'react';
import { useLocation } from 'wouter';
import { useT } from '@/app/i18n';
import { markBusy } from '@/services/busy';
import { DomainError } from '@/domain/errors';
import type { Rect, Size } from '@/domain/geometry';
import { DEFAULT_PLACEMENT } from '@/domain/models/cardImagePlacement';
import type { CardImagePlacement } from '@/domain/models/cardImagePlacement';
import {
  PERSONAL_PHOTO_RECT,
  PERSONAL_PHOTO_RECTS,
  clampedPhotoPlacement,
  photoEffectiveDPI,
  photoImageRect,
  suggestedPhotoPlacement,
} from '@/domain/photos/layout';
import { HINT_MAX_SIDE, photoHints, skinFace, type PhotoHint } from '@/domain/photos/faceHints';
import { a4PageSizePoints } from '@/domain/units';
import { CANVAS_PIXEL_BUDGET, decodeImage, fitSize } from '@/services/image';
import { exportPersonalPhotosPdf } from '@/services/pdf';
import { printPdf, saveFile } from '@/services/print';
import { storage } from '@/services/storage';
import { Button, Card, Screen, Slider, Toggle, useToast } from '@/ui';
import { FileButton } from './CardViews';
import { NamePanel } from './EditorPanels';
import { useBlobUrl } from './useBlobUrl';
import { errorText } from './useProjectEditor';
import type { ProjectEditor } from './useProjectEditor';

const MAX_SIDE = 4096;
/** Same per-canvas budget as card artwork: iOS kills tabs that hold larger canvases. */
/** ImageImportService.maximumInputBytes. */
const MAXIMUM_IMAGE_BYTES = 80 * 1024 * 1024;
const NUDGE = 0.01;

interface FaceDetectorLike {
  detect(image: ImageBitmapSource): Promise<{ boundingBox: DOMRectReadOnly }[]>;
}

/**
 * PersonalPhotoService.prepare: decode with EXIF orientation (downscaled above the decode cap),
 * cap the long side at 4096 px and the area at 12 MP,
 * flatten onto white, and frame the face when exactly one is found (PLAN D12: only where the
 * browser has FaceDetector; elsewhere the user frames by hand).
 */
async function preparePortrait(file: File): Promise<{
  blob: Blob;
  size: Size;
  placement: CardImagePlacement;
  framed: boolean;
  hints: PhotoHint[];
}> {
  if (file.size === 0) throw new DomainError({ code: 'imageDecodingFailed' });
  if (file.size > MAXIMUM_IMAGE_BYTES) throw new DomainError({ code: 'fileTooLarge' });
  const bitmap = await decodeImage(file);
  try {
    const size = fitSize(bitmap.width, bitmap.height, CANVAS_PIXEL_BUDGET, MAX_SIDE);
    const canvas = new OffscreenCanvas(size.width, size.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new DomainError({ code: 'imageEncodingFailed' });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, size.width, size.height);
    let faces: { boundingBox: DOMRectReadOnly }[] = [];
    const Detector = (globalThis as { FaceDetector?: new (o: object) => FaceDetectorLike })
      .FaceDetector;
    if (Detector) {
      faces = await new Detector({ fastMode: false, maxDetectedFaces: 2 })
        .detect(bitmap)
        .catch(() => []);
    }
    // FACE-2: a small copy for the classical skin detector and the hints.
    const smallSize = fitSize(size.width, size.height, CANVAS_PIXEL_BUDGET, HINT_MAX_SIDE);
    const small = new OffscreenCanvas(smallSize.width, smallSize.height);
    const smallCtx = small.getContext('2d');
    if (!smallCtx) throw new DomainError({ code: 'imageEncodingFailed' });
    smallCtx.drawImage(canvas, 0, 0, smallSize.width, smallSize.height);
    const pixels = smallCtx.getImageData(0, 0, smallSize.width, smallSize.height);
    const [found] = faces;
    // Two faces from the detector is a group photo: no single face to frame, and no guessing.
    const face =
      faces.length === 1 && found
        ? {
            x: found.boundingBox.x / bitmap.width,
            y: found.boundingBox.y / bitmap.height,
            width: found.boundingBox.width / bitmap.width,
            height: found.boundingBox.height / bitmap.height,
          }
        : faces.length === 0
          ? skinFace(pixels)
          : undefined;
    const placement = face ? suggestedPhotoPlacement(face, size) : DEFAULT_PLACEMENT;
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
    return {
      blob,
      size,
      placement,
      framed: face !== undefined,
      hints: photoHints(pixels, face, size),
    };
  } finally {
    bitmap.close();
  }
}

const pct = (rect: Rect, box: Size) => ({
  left: `${(rect.x / box.width) * 100}%`,
  top: `${(rect.y / box.height) * 100}%`,
  width: `${(rect.width / box.width) * 100}%`,
  height: `${(rect.height / box.height) * 100}%`,
});

/** One photo: the image placed exactly as the PDF places it, clipped to 30 x 40 mm. */
function PhotoBox({
  url,
  size,
  placement,
}: {
  url: string | undefined;
  size: Size | undefined;
  placement: CardImagePlacement;
}) {
  const rect = size ? photoImageRect(size, placement) : undefined;
  return (
    <>
      {url && rect ? (
        <img
          src={url}
          alt=""
          draggable={false}
          className="pointer-events-none absolute max-w-none select-none"
          style={pct(rect, PERSONAL_PHOTO_RECT)}
        />
      ) : null}
    </>
  );
}

export function PhotosScreen({ editor }: { readonly editor: ProjectEditor }) {
  const t = useT();
  const toast = useToast();
  const [, navigate] = useLocation();
  const { editor: state, dispatch } = editor;
  const [busy, setBusy] = useState<'import' | 'export' | undefined>(undefined);
  useEffect(() => (busy === undefined ? undefined : markBusy()), [busy]);
  const [framing, setFraming] = useState<string | undefined>(undefined);
  const [hints, setHints] = useState<readonly PhotoHint[]>([]);
  const [guides, setGuides] = useState(true);
  const [live, setLive] = useState({ dx: 0, dy: 0, pinch: 1 });
  const [gesture, setGesture] = useState<
    | {
        pointers: Map<number, { x: number; y: number }>;
        start: { x: number; y: number };
        dist: number;
      }
    | undefined
  >(undefined);
  const photo = state?.project.personalPhoto ?? { placement: DEFAULT_PLACEMENT };
  const url = useBlobUrl(photo.imageFileName);
  if (!state) return null;
  const size = photo.imageFileName === undefined ? undefined : editor.dims.get(photo.imageFileName);

  const setPlacement = (placement: CardImagePlacement, coalesce?: string) => {
    if (!size || photo.imageFileName === undefined) return;
    dispatch({
      type: 'setPersonalPhoto',
      photo: {
        imageFileName: photo.imageFileName,
        placement: clampedPhotoPlacement(placement, size),
      },
      ...(coalesce === undefined ? {} : { coalesce }),
    });
  };

  const importPortrait = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setBusy('import');
    try {
      const prepared = await preparePortrait(file);
      const fileName = await storage().blobs.put(prepared.blob, { mimeType: 'image/jpeg' });
      editor.rememberDims(fileName, prepared.size);
      dispatch({
        type: 'setPersonalPhoto',
        photo: { imageFileName: fileName, placement: prepared.placement },
      });
      setFraming(t(prepared.framed ? 'photos.framing.centered' : 'photos.framing.manual'));
      setHints(prepared.hints);
      await editor.saveNow();
    } catch (error) {
      toast.show(errorText(t, error));
    } finally {
      setBusy(undefined);
    }
  };

  const exportSheet = async (kind: 'pdf' | 'print') => {
    if (photo.imageFileName === undefined) return;
    setBusy('export');
    try {
      await editor.saveNow();
      const blob = await exportPersonalPhotosPdf(photo, state.project.name || t('photos.title'), {
        loadBlob: (name) => storage().blobs.get(name),
      });
      const fileName = `${state.project.name || 'Tibaeati'} 30x40mm-10-photos-A4.pdf`;
      if (kind === 'pdf') await saveFile(blob, fileName);
      else await printPdf(blob, fileName);
    } catch (error) {
      toast.show(t('photos.export.failed', { reason: errorText(t, error) }));
    } finally {
      setBusy(undefined);
    }
  };

  const shown: CardImagePlacement = {
    scale: photo.placement.scale * live.pinch,
    offsetX: photo.placement.offsetX + live.dx,
    offsetY: photo.placement.offsetY + live.dy,
  };
  const centre = (g: Map<number, { x: number; y: number }>) => {
    const list = [...g.values()];
    return {
      x: list.reduce((s, p) => s + p.x, 0) / Math.max(list.length, 1),
      y: list.reduce((s, p) => s + p.y, 0) / Math.max(list.length, 1),
    };
  };
  const spread = (g: Map<number, { x: number; y: number }>) => {
    const [a, b] = [...g.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const down = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const pointers = new Map(gesture?.pointers ?? []);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (gesture) setPlacementFromLive();
    setGesture({ pointers, start: centre(pointers), dist: spread(pointers) });
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (!gesture?.pointers.has(event.pointerId)) return;
    gesture.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const box = event.currentTarget.getBoundingClientRect();
    const c = centre(gesture.pointers);
    const d = spread(gesture.pointers);
    setLive({
      dx: (c.x - gesture.start.x) / box.width,
      dy: (c.y - gesture.start.y) / box.height,
      pinch: gesture.dist > 0 && d > 0 ? d / gesture.dist : 1,
    });
  };
  function setPlacementFromLive() {
    setPlacement(shown);
    setLive({ dx: 0, dy: 0, pinch: 1 });
  }
  const up = (event: PointerEvent<HTMLDivElement>) => {
    if (!gesture) return;
    const pointers = new Map(gesture.pointers);
    pointers.delete(event.pointerId);
    setPlacementFromLive();
    setGesture(
      pointers.size > 0 ? { pointers, start: centre(pointers), dist: spread(pointers) } : undefined,
    );
  };

  const dpi = size ? Math.floor(photoEffectiveDPI(size, photo.placement)) : 0;
  const page = a4PageSizePoints();
  const sheetBox = { width: page.width, height: page.height };

  return (
    <Screen
      title={t('photos.title')}
      backLabel={t('nav.back')}
      onBack={() => {
        void editor.saveNow().then(() => {
          navigate('/');
        });
      }}
    >
      <div className="mx-auto max-w-3xl space-y-4 pb-40">
        <p className="text-fg-muted">{t('photos.subtitle')}</p>

        <Card>
          <p className="text-xl font-bold text-accent">{t('photos.spec.size')}</p>
          <p>{t('photos.spec.layout')}</p>
          <p className="mt-1 text-sm text-fg-muted">{t('photos.spec.note')}</p>
          <a
            href="https://ur.gov.iq/index/show-eservice/51054/10037/org"
            target="_blank"
            rel="noopener noreferrer"
            className="focus-ring mt-2 inline-block text-sm text-accent underline"
          >
            {t('photos.spec.source')}
          </a>
        </Card>

        <Card className="space-y-3">
          <h2 className="font-bold">{t('photos.import.title')}</h2>
          <p className="text-sm text-fg-muted">{t('photos.import.body')}</p>
          <div className="flex">
            <FileButton
              label={
                photo.imageFileName === undefined
                  ? t('photos.import.add')
                  : t('photos.import.change')
              }
              accept="image/*"
              variant="primary"
              onFiles={(files) => {
                if (!busy) void importPortrait(files);
              }}
            />
          </div>
          {busy === 'import' ? <p role="status">{t('photos.import.preparing')}</p> : null}
          {framing ? (
            <p className="text-sm" role="status">
              {framing}
            </p>
          ) : null}
          {hints.length > 0 ? (
            <div className="rounded-md bg-warning-soft p-3 text-sm">
              <p className="font-semibold">{t('photos.hint.title')}</p>
              <ul className="list-disc ps-5">
                {hints.map((hint) => (
                  <li key={hint}>{t(`photos.hint.${hint}`)}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="text-xs text-fg-subtle">{t('photos.import.onDevice')}</p>
        </Card>

        {url && size ? (
          <Card className="space-y-3">
            <h2 className="font-bold">{t('photos.crop.title')}</h2>
            {/* A drag/pinch crop canvas: a custom widget; the buttons below are its keyboard path. */}
            <div
              dir="ltr"
              aria-label={t('photos.crop.a11y')}
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
              className="relative mx-auto w-full max-w-[250px] cursor-grab touch-none overflow-hidden border border-black bg-white select-none"
              style={{ aspectRatio: '3 / 4' }}
            >
              <PhotoBox url={url} size={size} placement={shown} />
              {guides ? (
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="pointer-events-none absolute inset-0 size-full text-accent"
                  aria-hidden="true"
                >
                  <g
                    fill="none"
                    stroke="currentColor"
                    strokeOpacity="0.75"
                    strokeWidth="1"
                    strokeDasharray="5 4"
                  >
                    <line x1="50" y1="0" x2="50" y2="100" vectorEffect="non-scaling-stroke" />
                    <ellipse
                      cx="50"
                      cy="41.5"
                      rx="30"
                      ry="29.5"
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                </svg>
              ) : null}
            </div>
            <p className="text-sm text-fg-muted">{t('photos.crop.hint')}</p>
            <Slider
              label={t('photos.crop.zoomA11y')}
              value={photo.placement.scale}
              min={1}
              max={4}
              step={0.01}
              onChange={(scale) => {
                setPlacement({ ...photo.placement, scale }, 'photo-zoom');
              }}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="secondary"
                onClick={() => {
                  setPlacement(DEFAULT_PLACEMENT);
                }}
              >
                {t('photos.crop.reset')}
              </Button>
              <Toggle label={t('photos.crop.guides')} checked={guides} onChange={setGuides} />
            </div>
            <div dir="ltr" className="grid grid-cols-4 gap-2">
              {(
                [
                  ['photos.nudge.left', -NUDGE, 0, '←'],
                  ['photos.nudge.right', NUDGE, 0, '→'],
                  ['photos.nudge.up', 0, -NUDGE, '↑'],
                  ['photos.nudge.down', 0, NUDGE, '↓'],
                ] as const
              ).map(([key, dx, dy, glyph]) => (
                <Button
                  key={key}
                  variant="secondary"
                  aria-label={t(key)}
                  onClick={() => {
                    setPlacement({
                      ...photo.placement,
                      offsetX: photo.placement.offsetX + dx,
                      offsetY: photo.placement.offsetY + dy,
                    });
                  }}
                >
                  {glyph}
                </Button>
              ))}
            </div>
            <p className={`text-sm ${dpi < 300 ? 'text-warning' : 'text-success'}`}>
              {t('photos.crop.dpi', { dpi })}
            </p>
            {dpi < 300 ? <p className="text-sm text-warning">{t('photos.crop.lowDpi')}</p> : null}
          </Card>
        ) : null}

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
          <h2 className="font-bold">{t('photos.preview.title')}</h2>
          <div
            role="img"
            aria-label={t('photos.preview.a11y')}
            className="relative mx-auto w-full max-w-md bg-white shadow-md ring-1 ring-border"
            style={{ aspectRatio: `${page.width} / ${page.height}` }}
          >
            {PERSONAL_PHOTO_RECTS.map((rect, i) => (
              <div key={i} className="absolute overflow-hidden" style={pct(rect, sheetBox)}>
                <PhotoBox url={url} size={size} placement={photo.placement} />
                {/* The 0.15 mm frame sits inside the 30 x 40 mm, like the PDF. */}
                <div className="absolute inset-0 border-[0.5px] border-black" />
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <h2 className="font-bold">{t('photos.guide.title')}</h2>
          <p className="text-sm text-fg-muted">{t('photos.guide.body')}</p>
        </Card>
      </div>

      <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 border-t border-border bg-chrome p-3 backdrop-blur-md">
        <div className="mx-auto grid max-w-3xl grid-cols-2 gap-2">
          <Button
            variant="secondary"
            disabled={photo.imageFileName === undefined || busy !== undefined}
            onClick={() => void exportSheet('print')}
          >
            {t('common.print')}
          </Button>
          <Button
            disabled={photo.imageFileName === undefined || busy !== undefined}
            onClick={() => void exportSheet('pdf')}
          >
            {t('export.pdf')}
          </Button>
        </div>
      </div>
    </Screen>
  );
}
