# Card extraction — cards@2 (current) and the cards@1 baseline

Measured 2026-11-29 with `npm run eval` (F1). Synthetic split only: it is a **regression guard,
not a claim about real scans**. Real accuracy needs the owner corpus (20 labelled scans for P0,
40 more from ≥ 2 other devices for P1; label them at `/#/dev/label` on the dev server, then run
`EVAL_CORPUS=<folder> npm run eval`).

`eval/cards.eval.ts` fails if a change matches fewer than 72 of the 72 synthetic cards, finds any
piece on a negative page, or lets the corner error p95 pass 1 mm.

## cards@2 — what changed and what it bought

| | cards@1 | cards@2 |
|---|---|---|
| Recall, Chromium / WebKit | 65 / 72 · 64 / 72 | 72 / 72 · 72 / 72 |
| False pieces on card pages | 3 · 4 | 0 · 0 |
| Corner error p50 / p95 (Chromium) | 0.24 / 2.32 mm | 0.07 / 0.65 mm |
| Time per page p50 (Chromium) | 265 ms | ≈ 335 ms |

- **Stage A** (`domain/scan/illumination.ts`): the lid is a cubic colour surface per channel,
  fitted by trimmed least squares to lid samples every 2 mm; foreground is colour away from that
  surface by more than max(30, 5 σ_lid) levels, or a Sobel edge on 3×3-smoothed luma above
  max(40, 6 × the median lid gradient). Fixes heavy noise (0 → 4 of 4) and a 34 % lamp falloff
  (2 → 4 of 4). The halo erosion is 2 px to match the smoothed edge.
- **Stage B, overview resolution** (`refineRect`): each side refitted as a line through its
  boundary points (rounded corners skipped, outliers trimmed). A dust speck joined to an edge no
  longer stretches the card (worst corner 3.1 → 0.1 mm).
- **Still open:** a laminate pouch (1.5 mm clear overhang) is measured with the pouch (worst
  corner ≈ 1.7 mm). The cut is still right for standard cards (snapped to the exact size around
  the centre); a 300 dpi inner/outer edge pass (plan §5.1-3) is the fix if real pouches need it.
  White-on-white worst corner ≈ 0.65 mm: the shadow is part of the edge.

## cards@1 baseline — what it showed

- Clean scans are solid: straight, rotated ±15°, eight per page, white-on-white with shadow,
  hologram, JPEG q60–95, dust, an open-lid edge strip, touching cards and 150 dpi all match at
  IoU ≥ 0.9 with corner error p50 ≈ 0.24 mm. No piece is ever found on a blank, text or cluttered
  page.
- **Heavy noise (σ ≈ 7 levels) finds nothing.** The Sobel test runs on unsmoothed luma, so noise
  crosses the 48 threshold almost everywhere, the whole page becomes one piece and is rejected
  as "covers the glass". Light noise (σ ≈ 3) is fine.
- **Strong light falloff (34 %) loses half the cards.** The lid colour is one global median from
  the border; where the lid is darker than that by > 30 levels it turns foreground and merges
  with the cards. A 15 % falloff is fine.
- **Laminate pouches** (1.5 mm clear overhang) are detected with the pouch: worst corner
  ≈ 2.3 mm. Still matched, but the cut includes the pouch edge.
- **Dust specks next to a card** join its piece and stretch the rectangle (worst corner ≈ 3 mm on
  the dust page). The closing radius (1.2 mm) bridges them; Stage B line fitting would ignore them.
- Both failure modes are exactly what plan §5.1 Stage A targets (illumination model + threshold
  relative to local lid noise); Stage B targets the laminate double edge. SCAN-2 must beat these
  numbers on the synthetic split and on the owner holdout.

## Card extraction cards@2 — synthetic (chromium)

Split: synthetic. Matching: IoU ≥ 0.9, one-to-one (plan §7).

| Metric | Value | n | 95 % interval |
|---|---|---|---|
| Recall | 100.0 % | 72 cards | 94.9 % – 100.0 % |
| False pieces, card pages | 0 | 18 pages | |
| False pieces, negative pages | 0 | 3 pages | target 0 |
| Corner error p50 / p95 | 0.07 / 0.65 mm | 72 | |
| Angle error p50 / p95 | 0.00 / 0.08° | 72 | |
| Time per page p50 / p95 | 338 / 432 ms | 21 | |

| Case | Kind | Labels | Detections | Matched | Worst corner mm |
|---|---|---|---|---|---|
| plain-straight | cards | 4 | 4 | 4 | 0.16 |
| plain-rotated | cards | 4 | 4 | 4 | 0.07 |
| plain-many | cards | 8 | 8 | 8 | 0.10 |
| white-on-white | cards | 3 | 3 | 3 | 0.65 |
| hologram | cards | 3 | 3 | 3 | 0.24 |
| laminate-overhang | cards | 3 | 3 | 3 | 1.68 |
| jpeg-q60 | cards | 4 | 4 | 4 | 0.08 |
| jpeg-q80 | cards | 4 | 4 | 4 | 0.07 |
| jpeg-q95 | cards | 4 | 4 | 4 | 0.08 |
| noise-light | cards | 4 | 4 | 4 | 0.07 |
| noise-heavy | cards | 4 | 4 | 4 | 0.12 |
| uneven-light-mild | cards | 4 | 4 | 4 | 0.08 |
| uneven-light-heavy | cards | 4 | 4 | 4 | 0.10 |
| dust | cards | 4 | 4 | 4 | 0.10 |
| page-edge | cards | 4 | 4 | 4 | 0.09 |
| touching | cards | 3 | 3 | 3 | 0.12 |
| low-dpi-150 | cards | 4 | 4 | 4 | 0.13 |
| mixed-worst | cards | 4 | 4 | 4 | 0.07 |
| negative-blank | blank | 0 | 0 | 0 | – |
| negative-text | text | 0 | 0 | 0 | – |
| negative-clutter | clutter | 0 | 0 | 0 | – |

## Card extraction cards@2 — synthetic (webkit-iphone)

Split: synthetic. Matching: IoU ≥ 0.9, one-to-one (plan §7).

| Metric | Value | n | 95 % interval |
|---|---|---|---|
| Recall | 100.0 % | 72 cards | 94.9 % – 100.0 % |
| False pieces, card pages | 0 | 18 pages | |
| False pieces, negative pages | 0 | 3 pages | target 0 |
| Corner error p50 / p95 | 0.06 / 0.57 mm | 72 | |
| Angle error p50 / p95 | 0.00 / 0.04° | 72 | |
| Time per page p50 / p95 | 436 / 543 ms | 21 | |

| Case | Kind | Labels | Detections | Matched | Worst corner mm |
|---|---|---|---|---|---|
| plain-straight | cards | 4 | 4 | 4 | 0.11 |
| plain-rotated | cards | 4 | 4 | 4 | 0.07 |
| plain-many | cards | 8 | 8 | 8 | 0.10 |
| white-on-white | cards | 3 | 3 | 3 | 0.63 |
| hologram | cards | 3 | 3 | 3 | 0.23 |
| laminate-overhang | cards | 3 | 3 | 3 | 1.64 |
| jpeg-q60 | cards | 4 | 4 | 4 | 0.08 |
| jpeg-q80 | cards | 4 | 4 | 4 | 0.07 |
| jpeg-q95 | cards | 4 | 4 | 4 | 0.08 |
| noise-light | cards | 4 | 4 | 4 | 0.07 |
| noise-heavy | cards | 4 | 4 | 4 | 0.12 |
| uneven-light-mild | cards | 4 | 4 | 4 | 0.07 |
| uneven-light-heavy | cards | 4 | 4 | 4 | 0.11 |
| dust | cards | 4 | 4 | 4 | 0.08 |
| page-edge | cards | 4 | 4 | 4 | 0.09 |
| touching | cards | 3 | 3 | 3 | 0.12 |
| low-dpi-150 | cards | 4 | 4 | 4 | 0.13 |
| mixed-worst | cards | 4 | 4 | 4 | 0.07 |
| negative-blank | blank | 0 | 0 | 0 | – |
| negative-text | text | 0 | 0 | 0 | – |
| negative-clutter | clutter | 0 | 0 | 0 | – |

## Card extraction cards@1 — synthetic (chromium)

Split: synthetic. Matching: IoU ≥ 0.9, one-to-one (plan §7).

| Metric | Value | n | 95 % interval |
|---|---|---|---|
| Recall | 90.3 % | 72 cards | 81.3 % – 95.2 % |
| False pieces, card pages | 3 | 18 pages | |
| False pieces, negative pages | 0 | 3 pages | target 0 |
| Corner error p50 / p95 | 0.24 / 2.32 mm | 65 | |
| Angle error p50 / p95 | 0.00 / 0.02° | 65 | |
| Time per page p50 / p95 | 265 / 380 ms | 21 | |

| Case | Kind | Labels | Detections | Matched | Worst corner mm |
|---|---|---|---|---|---|
| plain-straight | cards | 4 | 4 | 4 | 0.16 |
| plain-rotated | cards | 4 | 4 | 4 | 0.24 |
| plain-many | cards | 8 | 8 | 8 | 0.27 |
| white-on-white | cards | 3 | 3 | 3 | 0.85 |
| hologram | cards | 3 | 3 | 3 | 0.22 |
| laminate-overhang | cards | 3 | 3 | 3 | 2.34 |
| jpeg-q60 | cards | 4 | 4 | 4 | 0.33 |
| jpeg-q80 | cards | 4 | 4 | 4 | 0.26 |
| jpeg-q95 | cards | 4 | 4 | 4 | 0.25 |
| noise-light | cards | 4 | 4 | 4 | 0.34 |
| noise-heavy | cards | 4 | 0 | 0 | – |
| uneven-light-mild | cards | 4 | 4 | 4 | 0.26 |
| uneven-light-heavy | cards | 4 | 4 | 2 | 0.23 |
| dust | cards | 4 | 4 | 4 | 3.13 |
| page-edge | cards | 4 | 4 | 4 | 0.26 |
| touching | cards | 3 | 3 | 3 | 0.23 |
| low-dpi-150 | cards | 4 | 4 | 4 | 0.32 |
| mixed-worst | cards | 4 | 4 | 3 | 2.22 |
| negative-blank | blank | 0 | 0 | 0 | – |
| negative-text | text | 0 | 0 | 0 | – |
| negative-clutter | clutter | 0 | 0 | 0 | – |

## Card extraction cards@1 — synthetic (webkit-iphone)

Split: synthetic. Matching: IoU ≥ 0.9, one-to-one (plan §7).

| Metric | Value | n | 95 % interval |
|---|---|---|---|
| Recall | 88.9 % | 72 cards | 79.6 % – 94.3 % |
| False pieces, card pages | 4 | 18 pages | |
| False pieces, negative pages | 0 | 3 pages | target 0 |
| Corner error p50 / p95 | 0.24 / 3.02 mm | 64 | |
| Angle error p50 / p95 | 0.00 / 0.03° | 64 | |
| Time per page p50 / p95 | 366 / 484 ms | 21 | |

| Case | Kind | Labels | Detections | Matched | Worst corner mm |
|---|---|---|---|---|---|
| plain-straight | cards | 4 | 4 | 4 | 0.20 |
| plain-rotated | cards | 4 | 4 | 4 | 0.25 |
| plain-many | cards | 8 | 8 | 8 | 0.29 |
| white-on-white | cards | 3 | 3 | 3 | 0.83 |
| hologram | cards | 3 | 3 | 3 | 0.24 |
| laminate-overhang | cards | 3 | 3 | 3 | 2.27 |
| jpeg-q60 | cards | 4 | 4 | 4 | 0.26 |
| jpeg-q80 | cards | 4 | 4 | 4 | 0.24 |
| jpeg-q95 | cards | 4 | 4 | 4 | 0.25 |
| noise-light | cards | 4 | 4 | 4 | 0.33 |
| noise-heavy | cards | 4 | 0 | 0 | – |
| uneven-light-mild | cards | 4 | 4 | 4 | 0.27 |
| uneven-light-heavy | cards | 4 | 4 | 2 | 0.23 |
| dust | cards | 4 | 4 | 4 | 3.13 |
| page-edge | cards | 4 | 4 | 4 | 0.28 |
| touching | cards | 3 | 3 | 3 | 0.23 |
| low-dpi-150 | cards | 4 | 4 | 4 | 0.32 |
| mixed-worst | cards | 4 | 4 | 2 | 4.11 |
| negative-blank | blank | 0 | 0 | 0 | – |
| negative-text | text | 0 | 0 | 0 | – |
| negative-clutter | clutter | 0 | 0 | 0 | – |

