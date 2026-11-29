// F1 labelling tool, dev builds only (App.tsx registers /dev/label under import.meta.env.DEV).
// Writes the labels.json that `EVAL_CORPUS=<folder> npm run eval` reads: corners in mm per page.
import { useEffect, useState } from 'react';
import type { MouseEvent } from 'react';
import type { Point } from '@/domain/geometry';
import type { Quad } from '@/domain/eval/match';
import { rectCorners } from '@/domain/scan/cards';
import { openScanSource } from '@/services/scan';

interface LabelledPage {
  readonly file: string;
  readonly device: string;
  readonly session: string;
  readonly cards: readonly Quad[];
}

interface Current {
  readonly name: string;
  readonly url: string;
  readonly widthMM: number;
  readonly heightMM: number;
  readonly cards: readonly { quad: Quad; keep: boolean }[];
}

const asQuad = (points: readonly Point[]): Quad | undefined => {
  const [a, b, c, d] = points;
  return a && b && c && d ? [a, b, c, d] : undefined;
};

async function analyzeFile(file: File): Promise<Current> {
  const source = await openScanSource([file]);
  try {
    const page = await source.analyze(0);
    const k = 1 / page.overviewPxPerMM;
    const cards = page.cards.flatMap((card) => {
      const quad = asQuad(rectCorners(card.rect).map(([x, y]) => ({ x: x * k, y: y * k })));
      return quad ? [{ quad, keep: true }] : [];
    });
    return {
      name: file.name,
      url: URL.createObjectURL(page.overview),
      widthMM: page.widthMM,
      heightMM: page.heightMM,
      cards,
    };
  } finally {
    await source.close();
  }
}

const field = 'rounded-lg border border-border bg-surface px-3 py-2';
const button = 'focus-ring min-h-11 rounded-lg border border-border px-4 font-semibold';

export function LabelScreen() {
  const [device, setDevice] = useState('');
  const [session, setSession] = useState('');
  const [pages, setPages] = useState<readonly LabelledPage[]>([]);
  const [current, setCurrent] = useState<Current>();
  const [pending, setPending] = useState<readonly Point[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    const url = current?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [current?.url]);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    setPending([]);
    try {
      setCurrent(await analyzeFile(file));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const toggle = (index: number) => {
    setCurrent(
      (c) =>
        c && { ...c, cards: c.cards.map((x, i) => (i === index ? { ...x, keep: !x.keep } : x)) },
    );
  };

  // Four clicks, in order around the card, add a card the detector missed.
  const addPoint = (event: MouseEvent<HTMLButtonElement>) => {
    if (!current) return;
    const box = event.currentTarget.getBoundingClientRect();
    const point = {
      x: ((event.clientX - box.left) / box.width) * current.widthMM,
      y: ((event.clientY - box.top) / box.height) * current.heightMM,
    };
    const next = [...pending, point];
    const quad = asQuad(next);
    if (!quad) {
      setPending(next);
      return;
    }
    setPending([]);
    setCurrent({ ...current, cards: [...current.cards, { quad, keep: true }] });
  };

  const savePage = () => {
    if (!current) return;
    const cards = current.cards.filter((c) => c.keep).map((c) => c.quad);
    setPages((all) => [
      ...all.filter((p) => p.file !== current.name),
      { file: current.name, device, session, cards },
    ]);
    setCurrent(undefined);
  };

  const download = () => {
    const blob = new Blob([JSON.stringify({ pages }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'labels.json';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const points = (q: readonly Point[]) => q.map((p) => `${String(p.x)},${String(p.y)}`).join(' ');

  return (
    <main dir="ltr" className="mx-auto max-w-3xl space-y-4 p-4">
      <h1 className="text-xl font-bold">Label scans (dev)</h1>
      <p className="text-sm text-fg-muted">
        Put labels.json next to its images and run <code>EVAL_CORPUS=folder npm run eval</code>.
        Only the image file name is stored; images never leave this device.
      </p>
      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col text-sm">
          Device
          <input
            className={field}
            value={device}
            onChange={(e) => {
              setDevice(e.target.value);
            }}
          />
        </label>
        <label className="flex flex-col text-sm">
          Session
          <input
            className={field}
            value={session}
            onChange={(e) => {
              setSession(e.target.value);
            }}
          />
        </label>
        <label className="flex flex-col text-sm">
          Scan image
          <input type="file" accept="image/*" onChange={(e) => void pick(e.target.files?.[0])} />
        </label>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {current ? (
        <section className="space-y-3">
          <p className="text-sm">
            {current.name}: use the card buttons to drop or keep a detection; click four corners on
            the image to add a missed card ({pending.length}/4).
          </p>
          <button
            type="button"
            className="relative block w-full cursor-crosshair"
            aria-label="Add a corner of a missed card"
            onClick={addPoint}
          >
            <img src={current.url} alt="" className="block w-full" />
            <svg
              viewBox={`0 0 ${String(current.widthMM)} ${String(current.heightMM)}`}
              className="absolute inset-0 h-full w-full"
              aria-hidden="true"
            >
              {current.cards.map((c, i) => (
                <polygon
                  key={i}
                  points={points(c.quad)}
                  fill={c.keep ? 'rgb(0 160 80 / 0.15)' : 'none'}
                  stroke={c.keep ? 'rgb(0 160 80)' : 'rgb(220 40 40)'}
                  strokeWidth={0.6}
                  strokeDasharray={c.keep ? undefined : '2 2'}
                />
              ))}
              {pending.length > 0 ? (
                <polyline
                  points={points(pending)}
                  fill="none"
                  stroke="rgb(30 90 220)"
                  strokeWidth={0.6}
                />
              ) : null}
            </svg>
          </button>
          <ul className="flex flex-wrap gap-2">
            {current.cards.map((c, i) => (
              <li key={i}>
                <button
                  type="button"
                  className={button}
                  onClick={() => {
                    toggle(i);
                  }}
                >
                  Card {i + 1}: {c.keep ? 'keep' : 'dropped'}
                </button>
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <button type="button" className={button} onClick={savePage}>
              Save page
            </button>
            <button
              type="button"
              className={button}
              onClick={() => {
                setPending([]);
              }}
            >
              Clear corners
            </button>
          </div>
        </section>
      ) : null}
      <p className="text-sm">{pages.length} page(s) labelled.</p>
      <button type="button" className={button} disabled={pages.length === 0} onClick={download}>
        Download labels.json
      </button>
    </main>
  );
}
