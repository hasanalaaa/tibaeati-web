import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { useT } from '@/app/i18n';
import { appErrorOf, appErrorMessage } from '@/domain/errors';
import { formatFixed } from '@/domain/format';
import { createCardEntry } from '@/domain/models/cardEntry';
import { createPrintProject } from '@/domain/models/printProject';
import {
  matchStandardSize,
  quadToRect,
  rectCorners,
  type DetectedCard,
  type RotatedRect,
} from '@/domain/scan/cards';
import type { CardKind } from '@/domain/templates';
import { markBusy } from '@/services/busy';
import { saveFiles, type ExportFile } from '@/services/print';
import {
  DEFAULT_ASSUMED_SHORT_SIDE_MM,
  cardFiles,
  cardPng,
  openScanSource,
  type CardFileFormat,
  type CardSide,
  type ExtractedCard,
  type ScanPage,
  type ScanSource,
} from '@/services/scan';
import { storage, withEditorLock } from '@/services/storage';
import {
  Button,
  Card,
  IconButton,
  QuadEditor,
  Screen,
  SegmentedControl,
  Toggle,
  type Corners,
  type EditorBox,
} from '@/ui';
import { groupPieces, modeForKinds, type Group, type Pairing } from './groups';

interface Piece {
  readonly key: string;
  readonly page: number;
  /** Millimetres on its page. */
  readonly rect: RotatedRect;
  readonly card: ExtractedCard;
  readonly url: string;
  /** Drawn or moved in the editor: cut exactly as drawn. */
  readonly manual: boolean;
}

interface PageView {
  readonly page: ScanPage;
  readonly url: string;
  /** Per card of `page.cards`: true when the user drew or moved it. */
  readonly manual: readonly boolean[];
}

interface Result {
  readonly pages: readonly PageView[];
  readonly pieces: ReadonlyMap<string, Piece>;
  /** Short side given to images without a usable density; edits must cut with the same. */
  readonly assumedShortSideMM: number;
}

/** Paper widths a flatbed scans; the choice for images that do not say their size. */
const ASSUMED_SIDES = [
  { value: '210', label: 'A4', mm: 210 },
  { value: '215.9', label: 'Letter', mm: 215.9 },
] as const;

type Phase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'working'; readonly text: string }
  | { readonly kind: 'failed'; readonly text: string }
  | { readonly kind: 'done'; readonly result: Result };

const quarter = (n: number) => ((n % 4) + 4) % 4;

function RotateIcon({ clockwise }: { clockwise: boolean }) {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={clockwise ? '' : '-scale-x-100'}
    >
      <path d="M20 11a8 8 0 1 0-2.3 5.7" />
      <path d="M20 4v7h-7" />
    </svg>
  );
}

/** Numbered outlines of what was found, over the page itself. */
function PageOverview({
  view,
  numbers,
  onEdit,
  disabled,
}: {
  view: PageView;
  numbers: ReadonlyMap<string, number>;
  onEdit: () => void;
  disabled: boolean;
}) {
  const t = useT();
  const { page } = view;
  const w = page.widthMM * page.overviewPxPerMM;
  const h = page.heightMM * page.overviewPxPerMM;
  return (
    <figure className="m-0">
      <button
        type="button"
        aria-label={t('scanned.edit.open', { n: page.index + 1 })}
        onClick={onEdit}
        disabled={disabled}
        className="focus-ring relative block w-full cursor-pointer disabled:cursor-wait overflow-hidden rounded-md border border-border bg-white"
      >
        <img src={view.url} alt="" className="block w-full" />
        <svg viewBox={`0 0 ${String(w)} ${String(h)}`} className="absolute inset-0 h-full w-full">
          {page.cards.map((card, i) => {
            const n = numbers.get(`${String(page.index)}-${String(i)}`);
            const points = rectCorners(card.rect)
              .map(([x, y]) => `${String(x)},${String(y)}`)
              .join(' ');
            return (
              <g key={i}>
                <polygon
                  points={points}
                  fill="rgb(37 99 235 / 0.12)"
                  stroke="rgb(37 99 235)"
                  strokeWidth={Math.max(2, w / 300)}
                />
                <text
                  x={card.rect.cx}
                  y={card.rect.cy}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={w / 18}
                  fontWeight="700"
                  fill="rgb(37 99 235)"
                  stroke="white"
                  strokeWidth={w / 200}
                  paintOrder="stroke"
                >
                  {n ?? ''}
                </text>
              </g>
            );
          })}
        </svg>
      </button>
      <figcaption className="mt-1 text-center text-sm text-fg-muted">
        {t('scanned.page', { n: page.index + 1 })}
      </figcaption>
    </figure>
  );
}

function SideView({
  label,
  piece,
  turns,
  onTurn,
}: {
  label: string;
  piece: Piece;
  turns: number;
  onTurn: (delta: number) => void;
}) {
  const t = useT();
  return (
    <div className="min-w-0 flex-1">
      <div className="flex aspect-square items-center justify-center overflow-hidden rounded-md bg-surface-strong p-2">
        <img
          src={piece.url}
          alt={label}
          className="max-h-full max-w-full object-contain transition-transform"
          style={{ transform: `rotate(${String(quarter(turns) * 90)}deg)` }}
        />
      </div>
      <div className="mt-1 flex items-center justify-between gap-1">
        <span className="text-sm font-semibold">{label}</span>
        <span className="flex">
          <IconButton
            label={t('scanned.rotateLeft', { side: label })}
            onClick={() => {
              onTurn(-1);
            }}
          >
            <RotateIcon clockwise={false} />
          </IconButton>
          <IconButton
            label={t('scanned.rotateRight', { side: label })}
            onClick={() => {
              onTurn(1);
            }}
          >
            <RotateIcon clockwise />
          </IconButton>
        </span>
      </div>
    </div>
  );
}

/** Sides of a group in print order, honouring a user swap. */
function sidesOf(group: Group, swapped: boolean): string[] {
  const keys = group.back === undefined ? [group.front] : [group.front, group.back];
  return swapped ? keys.reverse() : keys;
}

function kindOf(card: ExtractedCard): CardKind | undefined {
  return matchStandardSize(card.widthMM, card.heightMM)?.id;
}

const pieceKey = (page: number, card: number) => `${String(page)}-${String(card)}`;

/** Cuts every card of one page at full resolution. */
async function cutPage(
  source: ScanSource,
  view: PageView,
  keep: (blob: Blob) => string,
  onCard: () => void,
  live: () => boolean = () => true,
): Promise<Piece[]> {
  const { page } = view;
  const k = 1 / page.overviewPxPerMM;
  const pieces: Piece[] = [];
  for (const [j, found] of page.cards.entries()) {
    // A newer pick or leaving the screen stops the cutting between cards, not only between pages.
    if (!live()) throw new DOMException('Superseded', 'AbortError');
    onCard();
    const manual = view.manual[j] ?? false;
    const card = await source.extract(page, found.rect, !manual);
    const r = found.rect;
    pieces.push({
      key: pieceKey(page.index, j),
      page: page.index,
      rect: { ...r, cx: r.cx * k, cy: r.cy * k, width: r.width * k, height: r.height * k },
      card,
      url: keep(card.png),
      manual,
    });
  }
  return pieces;
}

/** Cards stored as overview pixels become editor boxes in millimetres, and back. */
function toEditorBoxes(view: PageView): EditorBox[] {
  const k = 1 / view.page.overviewPxPerMM;
  return view.page.cards.flatMap((card, i) => {
    const [a, b, c, d] = rectCorners(card.rect).map(([x, y]) => [x * k, y * k] as const);
    return a && b && c && d ? [{ corners: [a, b, c, d], edited: false, source: i }] : [];
  });
}

/** Portrait pieces start turned to landscape; one tap fixes the rest. */
const defaultTurns = (pieces: Iterable<Piece>) =>
  [...pieces].filter((p) => p.card.heightMM > p.card.widthMM).map((p) => [p.key, 1] as const);

export function ScannedScreen() {
  const t = useT();
  const [, navigate] = useLocation();
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [pairing, setPairing] = useState<Pairing>('none');
  const [format, setFormat] = useState<CardFileFormat>('png');
  const [turns, setTurns] = useState<ReadonlyMap<string, number>>(new Map());
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [swapped, setSwapped] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const [pending, setPending] = useState<{ files: ExportFile[]; name: string } | undefined>();
  const [editing, setEditing] = useState<number>();
  const holdUpdate =
    phase.kind === 'working' ||
    phase.kind === 'done' ||
    busy !== undefined ||
    pending !== undefined;
  useEffect(() => (holdUpdate ? markBusy() : undefined), [holdUpdate]);
  const urls = useRef<string[]>([]);
  const files = useRef<readonly File[]>([]);
  const run = useRef(0);

  const revokeAll = () => {
    for (const url of urls.current) URL.revokeObjectURL(url);
    urls.current = [];
  };
  useEffect(
    () => () => {
      run.current += 1; // abandon a job in flight
      revokeAll();
    },
    [],
  );

  const errorText = (error: unknown) => {
    const known = appErrorOf(error);
    return known ? t(appErrorMessage(known)) : String(error);
  };

  const keep = (blob: Blob) => {
    const url = URL.createObjectURL(blob);
    urls.current.push(url);
    return url;
  };
  /** Frees previews no longer shown (each holds a full-resolution card in memory). */
  const forget = (gone: readonly string[]) => {
    const drop = new Set(gone);
    for (const url of drop) URL.revokeObjectURL(url);
    urls.current = urls.current.filter((url) => !drop.has(url));
  };

  async function process(
    picked: readonly File[],
    assumedShortSideMM: number = DEFAULT_ASSUMED_SHORT_SIDE_MM,
  ): Promise<void> {
    if (picked.length === 0) return;
    files.current = picked;
    const id = (run.current += 1);
    const live = () => run.current === id;
    // A preview made after this run went stale (new pick, unmount) is freed at once.
    const keepLive = (blob: Blob) => {
      const url = keep(blob);
      if (!live()) forget([url]);
      return url;
    };
    revokeAll();
    setTurns(new Map());
    setExcluded(new Set());
    setSwapped(new Set());
    setMessage(undefined);
    setPending(undefined);
    setPhase({ kind: 'working', text: t('scanned.analyzing', { page: 1, total: 1 }) });
    try {
      const source = await openScanSource(picked, assumedShortSideMM);
      const pages: PageView[] = [];
      const pieces = new Map<string, Piece>();
      try {
        for (let i = 0; i < source.pageCount; i += 1) {
          if (!live()) return;
          setPhase({
            kind: 'working',
            text: t('scanned.analyzing', { page: i + 1, total: source.pageCount }),
          });
          const page = await source.analyze(i);
          pages.push({ page, url: keepLive(page.overview), manual: page.cards.map(() => false) });
        }
        const total = pages.reduce((n, p) => n + p.page.cards.length, 0);
        let n = 0;
        for (const view of pages) {
          if (!live()) return;
          const cut = await cutPage(
            source,
            view,
            keepLive,
            () => {
              n += 1;
              setPhase({ kind: 'working', text: t('scanned.extracting', { n, total }) });
            },
            live,
          );
          for (const piece of cut) pieces.set(piece.key, piece);
        }
      } finally {
        await source.close();
      }
      if (!live()) return;
      setTurns(new Map(defaultTurns(pieces.values())));
      setPairing(pages.length >= 2 && pages.length % 2 === 0 ? 'sideways' : 'none');
      setPhase({ kind: 'done', result: { pages, pieces, assumedShortSideMM } });
    } catch (error) {
      if (live())
        setPhase({ kind: 'failed', text: t('scanned.failed', { reason: errorText(error) }) });
    }
  }

  const result = phase.kind === 'done' ? phase.result : undefined;

  /** Replaces one page's cards with the editor's boxes and cuts that page again. */
  const applyEdit = (index: number, boxes: readonly EditorBox[]) => {
    setEditing(undefined);
    const view = result?.pages[index];
    if (!result || !view) return;
    const k = view.page.overviewPxPerMM;
    const toPx = (c: Corners): Corners => {
      const s = ([x, y]: readonly [number, number]) => [x * k, y * k] as const;
      return [s(c[0]), s(c[1]), s(c[2]), s(c[3])];
    };
    const cards: DetectedCard[] = [];
    const manual: boolean[] = [];
    for (const box of boxes) {
      const original = box.source === undefined ? undefined : view.page.cards[box.source];
      if (original && !box.edited) {
        cards.push(original);
        manual.push(box.source === undefined ? false : (view.manual[box.source] ?? false));
      } else {
        cards.push({ rect: quadToRect(toPx(box.corners)), rectangularity: 1 });
        manual.push(true);
      }
    }
    const next: PageView = { ...view, page: { ...view.page, cards }, manual };
    const onPage = (key: string) =>
      key.split('+').some((part) => part.startsWith(`${String(index)}-`));
    // A re-cut belongs to the file it started on: a new pick (or leaving) makes it stale.
    const id = run.current;
    const live = () => run.current === id;
    void task(async () => {
      const source = await openScanSource(files.current, result.assumedShortSideMM);
      let cut: Piece[];
      try {
        cut = await cutPage(
          source,
          next,
          (blob) => {
            const url = keep(blob);
            if (!live()) forget([url]);
            return url;
          },
          () => undefined,
          live,
        );
      } finally {
        await source.close();
      }
      if (!live()) {
        forget(cut.map((piece) => piece.url));
        return;
      }
      // The pieces this edit replaces: their previews are no longer shown.
      forget([...result.pieces].filter(([key]) => onPage(key)).map(([, piece]) => piece.url));
      const without = <T,>(keys: Iterable<T>, test: (key: T) => boolean) =>
        [...keys].filter((key) => !test(key));
      setTurns((prev) => new Map([...without(prev, ([key]) => onPage(key)), ...defaultTurns(cut)]));
      setExcluded((prev) => new Set(without(prev, onPage)));
      setSwapped((prev) => new Set(without(prev, onPage)));
      // From the latest state, so another page's edit is never undone.
      setPhase((prev) => {
        if (prev.kind !== 'done') return prev;
        const pieces = new Map([...prev.result.pieces].filter(([key]) => !onPage(key)));
        for (const piece of cut) pieces.set(piece.key, piece);
        return {
          kind: 'done',
          result: {
            ...prev.result,
            pages: prev.result.pages.map((p, i) => (i === index ? next : p)),
            pieces,
          },
        };
      });
    });
  };
  const groups = useMemo(
    () =>
      result
        ? groupPieces(
            [...result.pieces.values()],
            result.pages.map((p) => p.page),
            pairing,
          )
        : [],
    [result, pairing],
  );
  const numbers = useMemo(() => {
    const map = new Map<string, number>();
    groups.forEach((g, i) => {
      for (const key of sidesOf(g, false)) map.set(key, i + 1);
    });
    return map;
  }, [groups]);

  const sideList = (group: Group): CardSide[] =>
    sidesOf(group, swapped.has(group.key)).flatMap((key) => {
      const piece = result?.pieces.get(key);
      return piece ? [{ card: piece.card, turns: turns.get(key) ?? 0 }] : [];
    });

  const baseName = (i: number) => `card-${String(i + 1).padStart(2, '0')}`;

  async function save(files: ExportFile[], name: string): Promise<void> {
    const outcome = await saveFiles(files, name);
    if (outcome === 'needsGesture') {
      setPending({ files, name });
      setMessage(t('scanned.saveReady'));
    } else {
      setPending(undefined);
      setMessage(outcome === 'cancelled' ? undefined : t('scanned.saved'));
    }
  }

  async function task(work: () => Promise<void>): Promise<void> {
    setBusy(t('scanned.working'));
    setMessage(undefined);
    try {
      await work();
    } catch (error) {
      setMessage(t('scanned.failed', { reason: errorText(error) }));
    } finally {
      setBusy(undefined);
    }
  }

  const saveOne = (group: Group, i: number) =>
    task(async () => {
      await save(
        await cardFiles(sideList(group), format, baseName(i), ['front', 'back']),
        baseName(i),
      );
    });

  const included = groups.filter((g) => !excluded.has(g.key));

  const saveAll = () =>
    task(async () => {
      const files: ExportFile[] = [];
      for (const [i, group] of groups.entries()) {
        if (excluded.has(group.key)) continue;
        files.push(...(await cardFiles(sideList(group), format, baseName(i), ['front', 'back'])));
      }
      await save(files, 'scanned-cards');
    });

  // The new PNGs exist before the project that uses them: hold the editor lock so a restore or
  // clean-up in another tab cannot remove them in between.
  const createProject = () =>
    task(() =>
      withEditorLock(async () => {
        const store = storage();
        const cards = [];
        const kinds: CardKind[] = [];
        let skipped = 0;
        for (const group of included) {
          const sides = sideList(group);
          const kind = sides[0] ? kindOf(sides[0].card) : undefined;
          if (!kind) {
            skipped += 1;
            continue;
          }
          const names: string[] = [];
          for (const side of sides) {
            // The editor lays cards out landscape; a side still standing up gets one more turn.
            const upright = quarter(side.turns) % 2 === 1;
            const portrait = upright
              ? side.card.widthMM > side.card.heightMM
              : side.card.heightMM > side.card.widthMM;
            const png = await cardPng(portrait ? { ...side, turns: side.turns + 1 } : side);
            names.push(await store.blobs.put(png, { mimeType: 'image/png' }));
          }
          const [front, back] = names;
          kinds.push(kind);
          cards.push(
            createCardEntry({
              kind,
              order: cards.length,
              ...(front === undefined ? {} : { frontImageFileName: front }),
              ...(back === undefined ? {} : { backImageFileName: back }),
            }),
          );
        }
        if (cards.length === 0) {
          setMessage(t('scanned.createProject.none'));
          return;
        }
        const project = createPrintProject(
          { name: t('scanned.projectName'), mode: modeForKinds(kinds), cards },
          new Date(),
        );
        await store.projects.save(project);
        if (skipped > 0) setMessage(t('scanned.createProject.skipped', { count: skipped }));
        navigate(`/project/${project.id}`);
      }),
    );

  const turn = (key: string, delta: number) => {
    setTurns((prev) => new Map(prev).set(key, (prev.get(key) ?? 0) + delta));
  };
  const toggleIn = (set: ReadonlySet<string>, key: string) => {
    const next = new Set(set);
    if (!next.delete(key)) next.add(key);
    return next;
  };

  const editingView = editing === undefined ? undefined : result?.pages[editing];
  const editingBoxes = useMemo(
    () => (editingView ? toEditorBoxes(editingView) : []),
    [editingView],
  );

  return (
    <Screen
      title={t('scanned.title')}
      backLabel={t('nav.back')}
      onBack={() => {
        navigate('/');
      }}
    >
      <Card className="mb-4 space-y-3">
        <p>{t('scanned.intro')}</p>
        <p className="text-sm text-fg-muted">{t('scanned.privacy')}</p>
        <label className="focus-ring inline-flex min-h-11 cursor-pointer items-center justify-center rounded-md bg-accent px-4 font-semibold text-on-accent has-focus-visible:outline-3">
          {phase.kind === 'idle' ? t('scanned.pick') : t('scanned.pickAgain')}
          <input
            type="file"
            accept="application/pdf,.pdf,image/*"
            multiple
            className="sr-only"
            disabled={phase.kind === 'working' || busy !== undefined}
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = '';
              void process(files);
            }}
          />
        </label>
      </Card>

      {phase.kind === 'working' ? (
        <p role="status" className="mb-4 font-semibold">
          {phase.text}
        </p>
      ) : null}
      {phase.kind === 'failed' ? (
        <p role="alert" className="mb-4 text-danger">
          {phase.text}
        </p>
      ) : null}

      {result && groups.length === 0 ? (
        <p role="alert" className="mb-4 text-warning">
          {t('scanned.none')}
        </p>
      ) : null}

      {result && groups.length > 0 ? (
        <>
          <p role="status" className="mb-3 font-semibold">
            {t('scanned.found', { count: result.pieces.size, pages: result.pages.length })}
          </p>

          <Card className="mb-4 space-y-4">
            {result.pages.some((p) => p.page.scale === 'assumed') ? (
              <div className="space-y-1">
                <h2 className="text-base font-bold">{t('scanned.scale.title')}</h2>
                <p className="text-sm text-fg-muted">
                  {t('scanned.scale.assumed', { mm: formatFixed(result.assumedShortSideMM, 1) })}
                </p>
                <SegmentedControl<string>
                  label={t('scanned.scale.title')}
                  value={String(result.assumedShortSideMM)}
                  onChange={(value) => {
                    if (busy !== undefined) return;
                    const side = ASSUMED_SIDES.find((o) => o.value === value)?.mm;
                    if (side !== undefined) void process(files.current, side);
                  }}
                  options={ASSUMED_SIDES.map((o) => ({
                    value: o.value,
                    label: o.label,
                    hint: t('scanned.size.one', { mm: formatFixed(o.mm, 1) }),
                  }))}
                />
              </div>
            ) : null}
            {result.pages.length >= 2 ? (
              <div className="space-y-1">
                <h2 className="text-base font-bold">{t('scanned.pairing')}</h2>
                <SegmentedControl<Pairing>
                  label={t('scanned.pairing')}
                  value={pairing}
                  onChange={setPairing}
                  options={[
                    {
                      value: 'none',
                      label: t('scanned.pairing.none'),
                      hint: t('scanned.pairing.none.hint'),
                    },
                    {
                      value: 'sideways',
                      label: t('scanned.pairing.sideways'),
                      hint: t('scanned.pairing.sideways.hint'),
                    },
                    {
                      value: 'upDown',
                      label: t('scanned.pairing.upDown'),
                      hint: t('scanned.pairing.upDown.hint'),
                    },
                  ]}
                />
              </div>
            ) : null}
            <div className="space-y-1">
              <h2 className="text-base font-bold">{t('scanned.format')}</h2>
              <SegmentedControl<CardFileFormat>
                label={t('scanned.format')}
                value={format}
                onChange={setFormat}
                options={[
                  { value: 'png', label: 'PNG', hint: t('scanned.format.png.hint') },
                  { value: 'jpeg', label: 'JPEG', hint: t('scanned.format.jpeg.hint') },
                  { value: 'pdf', label: 'PDF', hint: t('scanned.format.pdf.hint') },
                ]}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={busy !== undefined || included.length === 0}
                onClick={() => void saveAll()}
              >
                {t('scanned.saveAll', { count: included.length })}
              </Button>
              <Button
                variant="secondary"
                disabled={busy !== undefined || included.length === 0}
                onClick={() => void createProject()}
              >
                {t('scanned.createProject')}
              </Button>
            </div>
            <p className="text-sm text-fg-muted">{t('scanned.createProject.hint')}</p>
            {busy ? (
              <p role="status" className="font-semibold">
                {busy}
              </p>
            ) : null}
            {message ? (
              <div role="status" className="flex flex-wrap items-center gap-2">
                <p>{message}</p>
                {pending ? (
                  <Button
                    variant="secondary"
                    onClick={() => void task(() => save(pending.files, pending.name))}
                  >
                    {t('scanned.saveNow')}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </Card>

          <ul className="mb-6 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2">
            {groups.map((group, i) => {
              const keys = sidesOf(group, swapped.has(group.key));
              const first = result.pieces.get(keys[0] ?? '');
              if (!first) return null;
              const kind = kindOf(first.card);
              const sideLabel = (k: number) =>
                keys.length === 1
                  ? t('scanned.front')
                  : k === 0
                    ? t('scanned.front')
                    : t('scanned.back');
              return (
                <li key={group.key}>
                  <Card className="space-y-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="text-base font-bold">{t('scanned.card', { n: i + 1 })}</h3>
                      <span className="text-sm text-fg-muted">
                        {t(kind ? `scanned.kind.${kind}` : 'scanned.kind.other')}
                        {' · '}
                        <span dir="ltr">
                          {t('scanned.size', {
                            w: formatFixed(first.card.widthMM, 1),
                            h: formatFixed(first.card.heightMM, 1),
                          })}
                        </span>
                        {' · '}
                        <span dir="ltr">
                          {t('scanned.dpi', { dpi: Math.round(first.card.dpi) })}
                        </span>
                        {first.card.limit === 'source'
                          ? null
                          : ` · ${t(`scanned.limit.${first.card.limit}`)}`}
                        {first.manual ? ` · ${t('scanned.manual')}` : null}
                        {result.pages[first.page]?.page.scale === 'assumed'
                          ? ` · ${t('scanned.scale.tag')}`
                          : null}
                      </span>
                    </div>
                    <div className="flex gap-3">
                      {keys.map((key, k) => {
                        const piece = result.pieces.get(key);
                        return piece ? (
                          <SideView
                            key={key}
                            label={sideLabel(k)}
                            piece={piece}
                            turns={turns.get(key) ?? 0}
                            onTurn={(delta) => {
                              turn(key, delta);
                            }}
                          />
                        ) : null;
                      })}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="secondary"
                        disabled={busy !== undefined}
                        onClick={() => void saveOne(group, i)}
                      >
                        {t('scanned.save')}
                      </Button>
                      {keys.length === 2 ? (
                        <Button
                          variant="ghost"
                          onClick={() => {
                            setSwapped((s) => toggleIn(s, group.key));
                          }}
                        >
                          {t('scanned.swap')}
                        </Button>
                      ) : null}
                    </div>
                    <Toggle
                      label={t('scanned.include')}
                      checked={!excluded.has(group.key)}
                      onChange={() => {
                        setExcluded((s) => toggleIn(s, group.key));
                      }}
                    />
                  </Card>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}

      {result ? (
        <>
          <h2 className="mb-1 text-base font-bold">{t('scanned.pages')}</h2>
          <p className="mb-2 text-sm text-fg-muted">{t('scanned.edit.hint')}</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {result.pages.map((view) => (
              <PageOverview
                key={view.page.index}
                view={view}
                numbers={numbers}
                disabled={busy !== undefined}
                onEdit={() => {
                  setEditing(view.page.index);
                }}
              />
            ))}
          </div>
        </>
      ) : null}
      {editingView ? (
        <QuadEditor
          open
          title={t('scanned.edit.title', { n: editingView.page.index + 1 })}
          imageUrl={editingView.url}
          widthMM={editingView.page.widthMM}
          heightMM={editingView.page.heightMM}
          boxes={editingBoxes}
          label={(key, params) => t(`scanned.edit.${key}`, params)}
          onApply={(boxes) => {
            applyEdit(editingView.page.index, boxes);
          }}
          onClose={() => {
            setEditing(undefined);
          }}
        />
      ) : null}
    </Screen>
  );
}
