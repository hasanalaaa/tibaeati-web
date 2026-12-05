import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useT } from '@/app/i18n';
import { formatFixed } from '@/domain/format';
import type { Point } from '@/domain/geometry';
import { isDigitallyExact } from '@/domain/layout/types';
import { PAPER_SIZES, clampedExportDPI, duplexEdgeTitleKey } from '@/domain/models/projectSettings';
import {
  blockingIssues,
  canExport,
  preflightHeadline,
  warningIssues,
} from '@/domain/preflight/types';
import type { PreflightIssue } from '@/domain/preflight/types';
import { cardKindTitleKey } from '@/domain/templates';
import { pointsToMM } from '@/domain/units';
import { pngPageDpi } from '@/services/image';
import { browserCapabilities } from '@/services/print';
import { Button, Card, Screen, Slider, Toggle } from '@/ui';
import { FullScreenDialog } from './FullScreenDialog';
import { measureSlot } from './measure';
import { sheetNumberWithinKind } from './pageSequence';
import type { PreviewPageInfo } from './pageSequence';
import { useBitmaps } from './useBitmaps';
import { usePreview } from './usePreview';
import type { ExportStatus, PreviewData } from './usePreview';
import { ZoomStage } from './ZoomStage';

const THUMB_DPI = 36;
const INSPECT_DPI = 150;

/** Draws an ImageBitmap into a canvas that keeps the page's aspect ratio. */
function BitmapCanvas({ bitmap, label }: { readonly bitmap: ImageBitmap; readonly label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
  }, [bitmap]);
  return <canvas ref={ref} aria-label={label} className="block size-full" />;
}

function usePageTitle(data: PreviewData) {
  const t = useT();
  const mixed = data.project.mode === 'mixed';
  return (page: PreviewPageInfo) => {
    const sheet = mixed ? sheetNumberWithinKind(data.pages, page.sheetIndex) : page.sheetIndex + 1;
    if (mixed && page.kind) {
      return t(page.side === 'front' ? 'preview.page.frontKind' : 'preview.page.backKind', {
        sheet,
        kind: t(cardKindTitleKey(page.kind)),
      });
    }
    return t(page.side === 'front' ? 'preview.page.front' : 'preview.page.back', { sheet });
  };
}

function IssueList({ issues }: { readonly issues: readonly PreflightIssue[] }) {
  const t = useT();
  return (
    <ul className="space-y-2">
      {issues.map((issue) => (
        <li key={issue.id} className="text-sm">
          <span className="font-semibold">{t(issue.title)}</span>
          <span className="block text-fg-muted">{t(issue.detail)}</span>
        </li>
      ))}
    </ul>
  );
}

function StatusLine({ status, edge }: { readonly status: ExportStatus; readonly edge: string }) {
  const t = useT();
  if (status.phase === 'idle') return null;
  if (status.phase === 'running') {
    return (
      <p role="status">
        {status.total > 0
          ? t('export.progress', { done: status.done, total: status.total })
          : t('export.preparing')}
      </p>
    );
  }
  if (status.phase === 'cancelled') return <p role="status">{t('export.cancelled')}</p>;
  if (status.phase === 'error') {
    return (
      <p role="alert" className="text-danger">
        {t('export.failed', { reason: status.message ? t(status.message) : status.detail })}
      </p>
    );
  }
  const outcome = {
    downloaded: 'export.done.downloaded',
    shared: 'export.done.shared',
    opened: 'export.done.opened',
    dialog: 'export.done.printDialog',
    needsGesture: 'export.needsTap',
    unsupported: 'export.shareUnsupported',
    cancelled: 'export.cancelled',
  } as const;
  return (
    <div role="status" className="space-y-2">
      <p>{t(outcome[status.outcome])}</p>
      {status.warning ? (
        <p className="text-warning">{t('export.dpiReduced', status.warning)}</p>
      ) : null}
      {status.kind === 'pdf' ||
      status.kind === 'print' ||
      status.kind === 'fronts' ||
      status.kind === 'backs' ? (
        <div className="rounded-2xl bg-accent-soft p-3 text-sm">
          <p className="font-semibold">{t('export.hint.title')}</p>
          <p>{t('export.hint.body')}</p>
          <p>{t('export.hint.duplex', { edge })}</p>
        </div>
      ) : null}
    </div>
  );
}

function PageInspector({
  data,
  page,
  title,
  onClose,
}: {
  readonly data: PreviewData;
  readonly page: PreviewPageInfo;
  readonly title: string;
  readonly onClose: () => void;
}) {
  const t = useT();
  const pages = useMemo(() => [page], [page]);
  const bitmaps = useBitmaps(data.render, pages, INSPECT_DPI, 'image/jpeg', 'none');
  const [showSlots, setShowSlots] = useState(true);
  const [showSafe, setShowSafe] = useState(false);
  const [picked, setPicked] = useState<number | undefined>(undefined);
  const size = data.layout.pageSize;
  const safeMM = data.project.settings.safeAreaMM;
  const safePt = (safeMM / 25.4) * 72;
  const tap = (unit: Point) => {
    const x = unit.x * size.width;
    const y = unit.y * size.height;
    const index = page.slots.findIndex(
      (s) =>
        x >= s.rect.x &&
        x <= s.rect.x + s.rect.width &&
        y >= s.rect.y &&
        y <= s.rect.y + s.rect.height,
    );
    setPicked(index >= 0 ? index : undefined);
  };
  const slot = picked === undefined ? undefined : page.slots[picked];
  const m = slot && measureSlot(slot, size);
  const mm = (v: number) => t('inspector.mm', { value: formatFixed(v, 2) });
  return (
    <FullScreenDialog title={title} onClose={onClose}>
      <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
        <ZoomStage content={size} onTap={tap}>
          {bitmaps.status === 'ready' && bitmaps.bitmaps[0] ? (
            <div className="relative size-full bg-white">
              <BitmapCanvas bitmap={bitmaps.bitmaps[0]} label={title} />
              <svg
                viewBox={`0 0 ${size.width} ${size.height}`}
                className="pointer-events-none absolute inset-0 size-full"
                aria-hidden="true"
              >
                {page.slots.map((s, i) => (
                  <g key={i}>
                    {showSlots ? (
                      <rect
                        x={s.rect.x}
                        y={s.rect.y}
                        width={s.rect.width}
                        height={s.rect.height}
                        fill={i === picked ? 'rgb(28 137 143 / 0.18)' : 'none'}
                        stroke="#1c898f"
                        strokeWidth="0.8"
                      />
                    ) : null}
                    {showSafe ? (
                      <rect
                        x={s.rect.x + safePt}
                        y={s.rect.y + safePt}
                        width={Math.max(0, s.rect.width - 2 * safePt)}
                        height={Math.max(0, s.rect.height - 2 * safePt)}
                        fill="none"
                        stroke="#2a9d63"
                        strokeWidth="0.7"
                        strokeDasharray="4 3"
                      />
                    ) : null}
                  </g>
                ))}
              </svg>
            </div>
          ) : (
            <p role="status" className="p-6 text-center">
              {bitmaps.status === 'error' ? t('inspector.failed') : t('inspector.loading')}
            </p>
          )}
        </ZoomStage>
        <aside className="space-y-3 p-3 lg:w-72">
          <p className="text-sm text-fg-muted">{t('inspector.hint')}</p>
          <h3 className="font-semibold">{t('inspector.overlays')}</h3>
          <Toggle
            label={t('inspector.overlay.slots')}
            checked={showSlots}
            onChange={setShowSlots}
          />
          <Toggle
            label={t('inspector.overlay.safeArea', { mm: formatFixed(safeMM, 1) })}
            checked={showSafe}
            onChange={setShowSafe}
          />
          <h3 className="font-semibold">{t('inspector.measure.title')}</h3>
          {m && picked !== undefined ? (
            <dl className="grid grid-cols-2 gap-1 text-sm">
              <dt>{t('inspector.measure.card', { n: picked + 1 })}</dt>
              <dd dir="ltr">{`${formatFixed(m.widthMM, 2)} × ${formatFixed(m.heightMM, 2)}`}</dd>
              <dt>{t('inspector.measure.left')}</dt>
              <dd>{mm(m.leftMM)}</dd>
              <dt>{t('inspector.measure.right')}</dt>
              <dd>{mm(m.rightMM)}</dd>
              <dt>{t('inspector.measure.top')}</dt>
              <dd>{mm(m.topMM)}</dd>
              <dt>{t('inspector.measure.bottom')}</dt>
              <dd>{mm(m.bottomMM)}</dd>
            </dl>
          ) : (
            <p className="text-sm text-fg-muted">{t('inspector.measure.empty')}</p>
          )}
        </aside>
      </div>
    </FullScreenDialog>
  );
}

function DuplexOverlay({
  data,
  sheetIndex,
  title,
  onClose,
}: {
  readonly data: PreviewData;
  readonly sheetIndex: number;
  readonly title: string;
  readonly onClose: () => void;
}) {
  const t = useT();
  const pages = useMemo(
    () => data.pages.filter((p) => p.sheetIndex === sheetIndex),
    [data.pages, sheetIndex],
  );
  const bitmaps = useBitmaps(data.render, pages, INSPECT_DPI, 'image/png', 'none');
  const [opacity, setOpacity] = useState(0.5);
  const [difference, setDifference] = useState(false);
  const [backOnly, setBackOnly] = useState(false);
  const { settings } = data.project;
  const report = data.layout.registrationReport;
  // Turning the paper over: a long-edge flip mirrors left-right, a short-edge flip top-bottom.
  const flip = settings.duplexBindingEdge === 'longEdge' ? 'scale(-1, 1)' : 'scale(1, -1)';
  const size = data.layout.pageSize;
  return (
    <FullScreenDialog title={title} onClose={onClose}>
      <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
        <ZoomStage content={size}>
          {bitmaps.status === 'ready' && bitmaps.bitmaps.length === 2 ? (
            <div className="relative size-full bg-white" style={{ isolation: 'isolate' }}>
              {backOnly || !bitmaps.bitmaps[0] ? null : (
                <BitmapCanvas bitmap={bitmaps.bitmaps[0]} label={t('editor.side.front')} />
              )}
              {bitmaps.bitmaps[1] ? (
                <div
                  className="absolute inset-0"
                  style={{
                    transform: flip,
                    opacity: backOnly ? 1 : opacity,
                    mixBlendMode: difference && !backOnly ? 'difference' : 'normal',
                  }}
                >
                  <BitmapCanvas bitmap={bitmaps.bitmaps[1]} label={t('editor.side.back')} />
                </div>
              ) : null}
            </div>
          ) : (
            <p role="status" className="p-6 text-center">
              {bitmaps.status === 'error' ? t('inspector.failed') : t('inspector.loading')}
            </p>
          )}
        </ZoomStage>
        <aside className="space-y-3 p-3 lg:w-72">
          <p className="text-sm text-fg-muted">{t('duplexOverlay.explain')}</p>
          <Slider
            label={t('duplexOverlay.opacity')}
            value={opacity}
            min={0}
            max={1}
            step={0.05}
            valueText={`${Math.round(opacity * 100)}%`}
            onChange={setOpacity}
          />
          <Toggle
            label={t('duplexOverlay.difference')}
            checked={difference}
            onChange={setDifference}
          />
          <Toggle label={t('duplexOverlay.backOnly')} checked={backOnly} onChange={setBackOnly} />
          <h3 className="font-semibold">{t('duplexOverlay.report')}</h3>
          <dl className="grid grid-cols-2 gap-1 text-sm">
            <dt>{t('duplexOverlay.pairs')}</dt>
            <dd>{report.pairedCardCount}</dd>
            <dt>{t('duplexOverlay.deviation')}</dt>
            <dd className={isDigitallyExact(report) ? 'text-success' : 'text-warning'}>
              {t('inspector.mm', { value: formatFixed(report.maximumDigitalDeviationMM, 3) })}
            </dd>
            <dt>{t('duplexOverlay.gap')}</dt>
            <dd dir="ltr">{`${formatFixed(report.effectiveHorizontalGapMM, 2)} × ${formatFixed(report.effectiveVerticalGapMM, 2)} mm`}</dd>
            <dt>{t('duplexOverlay.edge')}</dt>
            <dd>{t(duplexEdgeTitleKey(settings.duplexBindingEdge))}</dd>
          </dl>
        </aside>
      </div>
    </FullScreenDialog>
  );
}

function Ready({
  data,
  api,
}: {
  readonly data: PreviewData;
  readonly api: ReturnType<typeof usePreview>;
}) {
  const t = useT();
  const pageTitle = usePageTitle(data);
  const thumbs = useBitmaps(data.render, data.pages, THUMB_DPI, 'image/jpeg', 'project');
  const [inspect, setInspect] = useState<PreviewPageInfo | undefined>(undefined);
  const [overlaySheet, setOverlaySheet] = useState<number | undefined>(undefined);
  const { settings } = data.project;
  const blocking = blockingIssues(data.report);
  const warnings = warningIssues(data.report);
  const info = data.report.issues.filter((i) => i.severity === 'information');
  const exportable = canExport(data.report);
  const pdfDpi = clampedExportDPI(data.project.settings);
  const pngDpi = Math.floor(pngPageDpi(data.layout.pageSize, pdfDpi));
  const running = api.status.phase === 'running';
  const cardCount = data.layout.frontPages.reduce((n, p) => n + p.length, 0);
  const edge = t(duplexEdgeTitleKey(settings.duplexBindingEdge));
  const sheets = data.pages.filter((p) => p.side === 'front');
  const pw = pointsToMM(data.layout.pageSize.width);
  const ph = pointsToMM(data.layout.pageSize.height);
  const caps = useMemo(() => browserCapabilities(), []);
  const [reversed, setReversed] = useState(false);
  // The likely OS first; every guide stays one tap away.
  const guides = caps.iosFamily
    ? (['ios', 'android', 'windows', 'mac'] as const)
    : (['windows', 'mac', 'android', 'ios'] as const);

  const duplexCard = (
    <Card>
      <h2 className="font-bold">{t('preview.duplex.title')}</h2>
      <p className="mb-3 text-sm text-fg-muted">{t('preview.duplex.body')}</p>
      <div className="flex flex-wrap gap-2">
        {sheets.map((page) => (
          <Button
            key={page.sheetIndex}
            variant="secondary"
            onClick={() => {
              setOverlaySheet(page.sheetIndex);
            }}
          >
            {data.project.mode === 'mixed' && page.kind
              ? t('preview.duplex.pairKind', {
                  kind: t(cardKindTitleKey(page.kind)),
                  n: sheetNumberWithinKind(data.pages, page.sheetIndex),
                })
              : t('preview.duplex.pair', { sheet: page.sheetIndex + 1 })}
          </Button>
        ))}
      </div>
      <Link
        href={`/project/${data.project.id}/verify`}
        className="focus-ring mt-3 inline-flex min-h-11 items-center rounded-md border border-border px-4 font-semibold"
      >
        {t('verify.open')}
      </Link>
    </Card>
  );
  // PRN-2: a printer set to manual duplex gets the two-file flow first.
  const manualCard = (
    <Card>
      <h2 className="font-bold">{t('manual.title')}</h2>
      {data.manualDuplex && (
        <p className="mb-2 text-sm font-semibold">{t('manual.activePrinter')}</p>
      )}
      <p className="mb-2 text-sm text-fg-muted">{t('manual.body')}</p>
      <ol className="mb-3 list-decimal space-y-1 ps-5 text-sm">
        <li>{t('manual.step1')}</li>
        <li>
          {t(
            settings.duplexBindingEdge === 'longEdge' ? 'manual.step2.long' : 'manual.step2.short',
          )}
        </li>
        <li>{t('manual.step3')}</li>
        <li>{t('manual.step4')}</li>
      </ol>
      <Toggle label={t('manual.reverse')} checked={reversed} onChange={setReversed} />
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          variant="secondary"
          disabled={!exportable || running}
          onClick={() => void api.exportSide('fronts', reversed)}
        >
          {t('manual.fronts')}
        </Button>
        <Button
          variant="secondary"
          disabled={!exportable || running}
          onClick={() => void api.exportSide('backs', reversed)}
        >
          {t('manual.backs')}
        </Button>
      </div>
    </Card>
  );

  return (
    <div className="space-y-4">
      <p className="text-fg-muted">{t('preview.subtitle')}</p>

      <Card>
        <h2 className="mb-2 font-bold">{t('preview.summary.title')}</h2>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-5">
          <div>
            <dt className="text-fg-muted">{t('preview.summary.paper')}</dt>
            <dd
              dir="ltr"
              className="text-end sm:text-start"
            >{`${PAPER_SIZES[settings.paperSize].displayName} · ${formatFixed(pw, 0)} × ${formatFixed(ph, 0)}`}</dd>
          </div>
          <div>
            <dt className="text-fg-muted">{t('preview.summary.cards')}</dt>
            <dd>{cardCount}</dd>
          </div>
          <div>
            <dt className="text-fg-muted">{t('preview.summary.sheets')}</dt>
            <dd>{sheets.length}</dd>
          </div>
          <div>
            <dt className="text-fg-muted">{t('preview.summary.duplex')}</dt>
            <dd>{edge}</dd>
          </div>
          <div>
            <dt className="text-fg-muted">{t('preview.summary.dpi')}</dt>
            <dd>{t('preview.summary.dpiValue', { dpi: clampedExportDPI(settings) })}</dd>
          </div>
        </dl>
      </Card>

      <Card>
        <h2 className="font-bold">{t('preview.preflight.title')}</h2>
        <p className={`text-sm ${exportable ? 'text-success' : 'text-danger'}`}>
          {t(preflightHeadline(data.report))}
        </p>
        {blocking.length > 0 ? (
          <div className="mt-3 rounded-2xl bg-danger-soft p-3">
            <h3 className="mb-1 text-sm font-semibold">{t('preview.preflight.blocking')}</h3>
            <IssueList issues={blocking} />
          </div>
        ) : null}
        {warnings.length > 0 ? (
          <div className="mt-3 rounded-2xl bg-warning-soft p-3">
            <h3 className="mb-1 text-sm font-semibold">{t('preview.preflight.warnings')}</h3>
            <IssueList issues={warnings} />
          </div>
        ) : null}
        {info.length > 0 ? (
          <details className="mt-3">
            <summary className="cursor-pointer text-sm font-semibold">
              {t('preview.preflight.info', { count: info.length })}
            </summary>
            <div className="mt-2">
              <IssueList issues={info} />
            </div>
          </details>
        ) : null}
      </Card>

      <section aria-labelledby="pages-title" className="space-y-2">
        <h2 id="pages-title" className="font-bold">
          {t('preview.pages.title')}
        </h2>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {data.pages.map((page, i) => {
            const bitmap = thumbs.status === 'ready' ? thumbs.bitmaps[i] : undefined;
            const title = pageTitle(page);
            return (
              <li key={page.index}>
                <button
                  type="button"
                  onClick={() => {
                    setInspect(page);
                  }}
                  aria-label={`${title}. ${t('preview.page.open')}`}
                  className="focus-ring block w-full rounded-xl p-1 text-start hover:bg-accent-soft"
                >
                  <span
                    className="block overflow-hidden rounded-md bg-white shadow-md ring-1 ring-border"
                    style={{
                      aspectRatio: `${data.layout.pageSize.width} / ${data.layout.pageSize.height}`,
                    }}
                  >
                    {bitmap ? <BitmapCanvas bitmap={bitmap} label={title} /> : null}
                    {thumbs.status === 'error' ? (
                      <span className="block p-2 text-xs text-danger">
                        {t('preview.page.renderFailed')}
                      </span>
                    ) : null}
                  </span>
                  <span className="mt-1 block text-xs">{title}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {data.manualDuplex ? (
        <>
          {manualCard}
          {duplexCard}
        </>
      ) : (
        <>
          {duplexCard}
          {manualCard}
        </>
      )}

      <Card>
        <details>
          <summary className="focus-ring min-h-11 cursor-pointer py-2 font-bold">
            {t('guide.title')}
          </summary>
          <dl className="mt-2 space-y-3 text-sm">
            {guides.map((os) => (
              <div key={os}>
                <dt className="font-semibold">{t(`guide.${os}.title`)}</dt>
                <dd className="text-fg-muted">{t(`guide.${os}.body`)}</dd>
              </div>
            ))}
          </dl>
        </details>
      </Card>

      <div className="h-36" />
      <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 border-t border-border bg-chrome p-3 backdrop-blur-md">
        <div className="mx-auto max-w-(--content-max) space-y-2">
          {!exportable && blocking[0] ? (
            <p role="alert" className="text-sm text-danger">
              {t('preview.preflight.exportBlocked', { reason: t(blocking[0].detail) })}
            </p>
          ) : null}
          <StatusLine status={api.status} edge={edge} />
          {pngDpi < pdfDpi ? (
            <p className="text-xs text-fg-muted">
              {t('export.pngDpi', { png: pngDpi, pdf: pdfDpi })}
            </p>
          ) : null}
          {caps.iosStandalone ? (
            // OUT-READY: in the iOS Home Screen app Save, Print and Share open the same share
            // sheet, so one button says so instead of three that do the same thing.
            <>
              <p className="text-sm text-fg-muted">{t('export.ios.hint')}</p>
              <div className="grid grid-cols-2 gap-2">
                <Button disabled={!exportable || running} onClick={() => void api.exportPdf()}>
                  {t('export.ios.one')}
                </Button>
                {running ? (
                  <Button variant="ghost" onClick={api.cancel}>
                    {t('export.cancel')}
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    disabled={!exportable}
                    onClick={() => void api.exportPng()}
                  >
                    {t('export.png')}
                  </Button>
                )}
              </div>
            </>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Button disabled={!exportable || running} onClick={() => void api.exportPdf()}>
                {t('export.pdf')}
              </Button>
              <Button
                variant="secondary"
                disabled={!exportable || running}
                onClick={() => void api.print()}
              >
                {t('export.print')}
              </Button>
              <Button
                variant="secondary"
                disabled={!exportable || running}
                onClick={() => void api.exportPng()}
              >
                {t('export.png')}
              </Button>
              {running ? (
                <Button variant="ghost" onClick={api.cancel}>
                  {t('export.cancel')}
                </Button>
              ) : (
                <Button variant="secondary" disabled={!exportable} onClick={() => void api.share()}>
                  {t('export.share')}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      {inspect ? (
        <PageInspector
          data={data}
          page={inspect}
          title={pageTitle(inspect)}
          onClose={() => {
            setInspect(undefined);
          }}
        />
      ) : null}
      {overlaySheet === undefined ? null : (
        <DuplexOverlay
          data={data}
          sheetIndex={overlaySheet}
          title={t('preview.duplex.pair', { sheet: overlaySheet + 1 })}
          onClose={() => {
            setOverlaySheet(undefined);
          }}
        />
      )}
    </div>
  );
}

export function PreviewScreen({ projectId }: { readonly projectId: string }) {
  const t = useT();
  const [, navigate] = useLocation();
  const api = usePreview(projectId);
  const { state } = api;
  return (
    <Screen
      title={t('preview.title')}
      backLabel={t('nav.back')}
      onBack={() => {
        navigate(`/project/${projectId}`);
      }}
    >
      {state.status === 'ready' ? (
        <Ready data={state.data} api={api} />
      ) : (
        <Card className="text-center" role="status">
          {state.status === 'loading'
            ? t('preview.loading')
            : state.status === 'notFound'
              ? t('preview.notFound')
              : t('preview.loadFailed')}
        </Card>
      )}
    </Screen>
  );
}
