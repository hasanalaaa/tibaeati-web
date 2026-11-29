// F1 evaluation harness. Loaded only through testHook in the `test-e2e` build: renders a synthetic
// A4 scan, runs the real card extraction on it and scores the result against the known truth.
import { cardQuad, PAGE_MM } from '@/domain/eval/corpus';
import type { SyntheticCard, SyntheticCase } from '@/domain/eval/corpus';
import { angleErrorDeg, cornerErrorMM, matchQuads } from '@/domain/eval/match';
import type { Quad } from '@/domain/eval/match';
import type { PageResult } from '@/domain/eval/metrics';
import { seededRandom } from '@/domain/eval/rng';
import { rectCorners } from '@/domain/scan/cards';
import { openScanSource } from '@/services/scan';

type Ctx = OffscreenCanvasRenderingContext2D;

const CORNER_RADIUS_MM = 3.18;

function roundedRect(ctx: Ctx, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(-w / 2, -h / 2, w, h, r);
}

function drawCard(ctx: Ctx, card: SyntheticCard, px: number, rand: () => number): void {
  const [tl, tr, , bl] = cardQuad(card);
  const w = Math.hypot(tr.x - tl.x, tr.y - tl.y) * px;
  const h = Math.hypot(bl.x - tl.x, bl.y - tl.y) * px;
  const r = CORNER_RADIUS_MM * px;
  ctx.save();
  ctx.translate(card.cx * px, card.cy * px);
  ctx.rotate((card.angleDeg * Math.PI) / 180);

  if (card.style === 'laminate') {
    // Clear pouch 1.5 mm past the card: barely visible, must not widen the detected rectangle much.
    const o = 1.5 * px;
    roundedRect(ctx, w + 2 * o, h + 2 * o, r + o);
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.08)';
    ctx.lineWidth = Math.max(1, 0.1 * px);
    ctx.stroke();
  }

  roundedRect(ctx, w, h, r);
  if (card.style === 'whiteOnWhite') {
    ctx.shadowColor = 'rgba(0,0,0,0.28)';
    ctx.shadowBlur = 0.8 * px;
    ctx.shadowOffsetX = 0.2 * px;
    ctx.shadowOffsetY = 0.3 * px;
    ctx.fillStyle = '#fbfbf9';
    ctx.fill();
    ctx.shadowColor = 'transparent';
  } else if (card.style === 'hologram') {
    const g = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
    ['#c9f', '#9cf', '#9fc', '#ff9', '#fc9', '#c9f'].forEach((c, i, all) => {
      g.addColorStop(i / (all.length - 1), c);
    });
    ctx.fillStyle = g;
    ctx.fill();
  } else {
    ctx.fillStyle = `hsl(${String(Math.floor(rand() * 360))} 45% 55%)`;
    ctx.fill();
  }

  // Card content: a photo box and text lines, so edges exist inside the card as on real ones.
  ctx.clip();
  ctx.fillStyle = card.style === 'whiteOnWhite' ? 'rgba(0,0,0,0.25)' : 'rgba(255,255,255,0.55)';
  ctx.fillRect(-w / 2 + 0.06 * w, -h / 2 + 0.2 * h, 0.25 * w, 0.55 * h);
  for (let line = 0; line < 4; line += 1) {
    ctx.fillRect(
      -w / 2 + 0.36 * w,
      -h / 2 + (0.25 + line * 0.14) * h,
      (0.3 + rand() * 0.3) * w,
      0.05 * h,
    );
  }
  if (card.style === 'hologram') {
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 0.3 * px;
    for (let x = -w; x < w; x += 2 * px) {
      ctx.beginPath();
      ctx.moveTo(x, -h / 2);
      ctx.lineTo(x + h, h / 2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawNegative(ctx: Ctx, c: SyntheticCase, px: number, rand: () => number): void {
  if (c.kind === 'text') {
    ctx.fillStyle = '#222';
    ctx.font = `${String(Math.round(3.5 * px))}px serif`;
    const words = 'lorem ipsum dolor sit amet consectetur'.split(' ');
    for (let y = 25; y < PAGE_MM.height - 20; y += 7) {
      const line = Array.from(
        { length: 8 + Math.floor(rand() * 6) },
        () => words[Math.floor(rand() * words.length)] ?? '',
      );
      ctx.fillText(line.join(' '), 20 * px, y * px);
    }
  } else if (c.kind === 'clutter') {
    // Pen strokes, a mug ring and small stickers: all under the 15 mm minimum or not rectangles.
    const at = () => [rand() * PAGE_MM.width * px, rand() * PAGE_MM.height * px] as const;
    ctx.lineWidth = 0.5 * px;
    for (let i = 0; i < 12; i += 1) {
      ctx.strokeStyle = `hsl(${String(Math.floor(rand() * 360))} 60% 35%)`;
      ctx.beginPath();
      ctx.moveTo(...at());
      ctx.bezierCurveTo(...at(), ...at(), ...at());
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(120,70,20,0.35)';
    ctx.lineWidth = 2 * px;
    ctx.beginPath();
    ctx.arc(140 * px, 200 * px, 40 * px, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < 6; i += 1) {
      ctx.fillStyle = `hsl(${String(Math.floor(rand() * 360))} 70% 60%)`;
      ctx.fillRect(rand() * 190 * px, rand() * 280 * px, 10 * px, 10 * px);
    }
  }
}

/** The synthetic page as the file a user would pick. */
export async function renderCase(c: SyntheticCase): Promise<File> {
  const px = c.dpi / 25.4;
  const width = Math.round(PAGE_MM.width * px);
  const height = Math.round(PAGE_MM.height * px);
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2d context unavailable');
  const rand = seededRandom(c.seed * 7919);

  ctx.fillStyle = '#f3f3f0';
  ctx.fillRect(0, 0, width, height);
  if (c.pageEdge) {
    ctx.fillStyle = '#1d1d1f';
    ctx.fillRect(0, 0, 9 * px, height);
  }
  for (const card of c.cards) drawCard(ctx, card, px, rand);
  drawNegative(ctx, c, px, rand);

  if (c.lightFalloff > 0) {
    const g = ctx.createRadialGradient(
      width * 0.2,
      height * 0.15,
      0,
      width * 0.2,
      height * 0.15,
      height,
    );
    g.addColorStop(0, '#ffffff');
    const far = Math.round(255 * (1 - c.lightFalloff));
    g.addColorStop(1, `rgb(${String(far)} ${String(far)} ${String(far)})`);
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
  }
  for (let i = 0; i < c.dust; i += 1) {
    ctx.fillStyle = `rgba(40,40,40,${String(0.4 + rand() * 0.5)})`;
    ctx.beginPath();
    ctx.arc(rand() * width, rand() * height, (0.1 + rand() * 0.3) * px, 0, Math.PI * 2);
    ctx.fill();
  }
  if (c.noise > 0) {
    const image = ctx.getImageData(0, 0, width, height);
    const d = image.data;
    for (let i = 0; i < d.length; i += 4) {
      // Sum of two uniforms: a cheap bell curve.
      const n = (rand() + rand() - 1) * c.noise;
      d[i] = (d[i] ?? 0) + n;
      d[i + 1] = (d[i + 1] ?? 0) + n;
      d[i + 2] = (d[i + 2] ?? 0) + n;
    }
    ctx.putImageData(image, 0, 0);
  }

  const blob = await canvas.convertToBlob(
    c.jpegQuality === undefined
      ? { type: 'image/png' }
      : { type: 'image/jpeg', quality: c.jpegQuality },
  );
  return new File([blob], `${c.id}.${c.jpegQuality === undefined ? 'png' : 'jpg'}`, {
    type: blob.type,
  });
}

/** Detections of one page as millimetre quads, plus how long analysis took. */
export async function detectQuads(file: File): Promise<{ quads: Quad[]; ms: number }> {
  const source = await openScanSource([file]);
  try {
    const started = performance.now();
    const page = await source.analyze(0);
    const ms = performance.now() - started;
    const quads = page.cards.map((card): Quad => {
      const [a, b, c, d] = rectCorners(card.rect).map(([x, y]) => ({
        x: x / page.overviewPxPerMM,
        y: y / page.overviewPxPerMM,
      }));
      if (!a || !b || !c || !d) throw new Error('rectangle without four corners');
      return [a, b, c, d];
    });
    return { quads, ms };
  } finally {
    await source.close();
  }
}

export function scorePage(
  id: string,
  kind: PageResult['kind'],
  labels: readonly Quad[],
  detected: { readonly quads: readonly Quad[]; readonly ms: number },
): PageResult {
  const pairs = matchQuads(labels, detected.quads).flatMap((m) => {
    const l = labels[m.label];
    const d = detected.quads[m.detection];
    return l && d ? [[l, d] as const] : [];
  });
  return {
    id,
    kind,
    labels: labels.length,
    detections: detected.quads.length,
    matched: pairs.length,
    cornerErrorsMM: pairs.map(([l, d]) => cornerErrorMM(l, d)),
    angleErrorsDeg: pairs.map(([l, d]) => angleErrorDeg(l, d)),
    ms: detected.ms,
  };
}

export async function evalSyntheticCase(c: SyntheticCase): Promise<PageResult> {
  const detected = await detectQuads(await renderCase(c));
  return scorePage(c.id, c.kind, c.cards.map(cardQuad), detected);
}
