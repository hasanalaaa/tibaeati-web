# Tibaeati Web — Whole-System Development Plan (v1.0, 2026-11-29)

Status: **draft for adversarial review.** Nothing in this document is approved until it has survived the
red-team pass described in §9 and the owner has accepted the triaged result.

Audience: the owner, the implementing engineer (one main thread, see §1.4), and an external reviewer AI
that will attack this plan. Everything here is written so a reader who has never seen the code can
judge it; file paths are given so a reader who has the code can verify every claim.

How to read it:

- §1 fixed rules that every item must obey. An item that breaks one is wrong, however clever.
- §2 what exists today (verified against the code on 2026-11-29, version 1.2.0).
- §3 cross-cutting foundations that most upgrades depend on. They come first.
- §4 one section per system: what it is, how it works now, what is weak, the upgrade, what the
  user gets afterwards, the exact build steps, how we prove it works, risks.
- §5 phases and order. §6 metrics. §7 risk register. §8 open questions for the owner.
- §9 how this plan is managed: IDs, status, review loop, change control.
- §10 weaknesses the author already suspects (attack these first).

---

## 1. Fixed rules (never break)

### 1.1 Product invariants (from `SPEC.md`, plus owner decisions in this project)

| ID | Rule |
|---|---|
| N1 | **Everything runs on the user's device.** No backend, no account, no relay, no helper program, no telemetry, no CDN at runtime. The only network traffic is the app's own static files from its own origin. Owner, 2026-11-29: "كل شيء يكون محلي على الجهاز"; many users, each with different phones and printers. |
| N2 | **Physical sizes are exact.** Card templates are integer micrometres. The layout engine never scales a card to fit. PDF geometry is 1:1. |
| N3 | Works offline after the first visit; installable (Home Screen / Dock). |
| N4 | Arabic first (RTL), English second; light and dark. |
| N5 | No data loss: autosave, previous versions, one-file backup and restore. |
| N6 | No native app. No Swift, no App Store, no developer account (the reason this web app exists). |
| N7 | The user's personal data (ID cards, passports, faces) never leaves the device and is never committed to git, not even as test fixtures. |

### 1.2 Platform limits we design for (not around)

| Limit | Consequence for every design here |
|---|---|
| iOS Safari refuses canvases above ~16.7 MP and kills tabs that hold several large ones | Every raster job declares its pixel budget; tiles or region renders above it. Today: `CANVAS_PIXEL_BUDGET` = 12 MP (`src/services/image/placement.ts`), but the new card extractor uses 16 MP (`src/services/scan/cardScan.ts`). **Inconsistency to fix in F4.** |
| iOS Safari: no `FaceDetector`, no `BarcodeDetector`, partial `OffscreenCanvas` support history, WebAssembly SIMD available on current iOS | ML must ship its own runtime or use classical CV. Decision gate F5. |
| iOS Safari evicts script-writable storage of a **website** after 7 days without interaction; the installed Home-Screen app is exempt | Storage plan DATA-2 must detect "not installed" and say so. |
| No silent printing from a browser | Printing stays OS dialog / share sheet + "Actual size / 100 %" guidance (`PLAN.md` D19). |
| No direct scanner access (eSCL/AirScan) without a relay, and relays are forbidden by N1 | Scans arrive as files from the printer's own app (PDF or image). Already decided and shipped in 1.1.0. |

### 1.3 Engineering rules

- Layers (`ARCHITECTURE.md`): `app → features → ui/services → domain → lib`. Domain is pure and runs in
  Node (Vitest). Services do I/O. Features never import each other.
- Every step lands green: `npm run check` (prettier, eslint, tsc strict, vitest, build) and
  `npm run e2e` (Playwright, Chromium + WebKit iPhone), then commit, push, `npm run deploy`.
- No new dependency without an ADR in `docs/adr/` that states size (gzip), licence, what it replaces,
  and why own code is worse. Heavy code is lazy-loaded and precached only when its feature is used.
- Persisted shapes (IndexedDB v1, backup format v1) are frozen contracts (`docs/contracts.md`). Any
  change ships a migration + test.
- Smart (vision) features are **never silent**: the user sees what was detected and can correct it.
  A wrong automatic result must be cheaper to fix than doing the task by hand.

### 1.4 Who builds

One main thread implements everything and commits to `main` after each green step (owner rule,
2026-11-28). Cheap read-only helper agents only for heavy reading/mapping. This plan is sized for
that: items are small, ordered, and independently shippable.

---

## 2. Current state (verified 2026-11-29, v1.2.0)

Stack: Vite 8, React 19, TypeScript 6 strict (`exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`),
Tailwind v4, wouter (hash routing), Dexie (IndexedDB), zod, pdf-lib, pdfjs-dist (lazy), fflate,
qrcode-generator, vite-plugin-pwa (`injectManifest`, `src/sw.ts`). Hosted as static assets on
Cloudflare (`wrangler deploy`). CI: GitHub Actions runs checks + e2e.

Tests: 316 unit tests (Vitest) + 20 e2e scenarios × 2 browsers = 40 e2e runs, all green.

### 2.1 System inventory

"Smart" = makes a decision from pixels or data without the user spelling it out.

| ID | System | Smart | Main files |
|---|---|---|---|
| SCAN | Card extraction from scanned files (new in 1.2.0) | yes | `src/domain/scan/cards.ts`, `src/services/scan/cardScan.ts`, `src/features/scanned/*` |
| IMP | Image import (decode, EXIF, dedupe, PDF→images) | partly | `src/services/image/decode.ts`, `src/features/editor/useProjectEditor.ts` (`importFiles`) |
| QUAL | Scan/photo quality grading | yes | `src/domain/scan/quality.ts`, `luma.ts` |
| ENH | Image enhancement | yes | `src/domain/scan/enhance.ts`, `scanOps.ts`, `src/features/editor/EnhanceSheet.tsx` |
| DOCSCAN | Camera document scanner + perspective crop | **missing** (planned as D13 in `PLAN.md`, never built) | — |
| FACE | Face framing for personal photos | partly (only where `FaceDetector` exists, i.e. not iOS) | `src/features/editor/PhotosScreen.tsx`, `src/domain/photos/layout.ts` |
| EDIT | Card editor + image placement (pan/zoom/rotate, smart fit, undo) | light | `src/features/editor/*`, `model/placementMath.ts`, `editorState.ts` |
| LAYOUT | Layout engine (µm grid, mixed flow, capacity) | rules | `src/domain/layout/engine.ts`, `templates.ts`, `units.ts` |
| DUPLEX | Duplex back registration + calibration transform | maths | `src/domain/layout/duplex.ts`, `models/projectSettings.ts` |
| PRN | Printer profiles + output optimisation | rules | `src/domain/printers/*`, `services/storage/printerStore.ts` |
| CAL | Calibration sheet + auto-calibration wizard | yes | `src/domain/calibration/*`, `src/domain/scan/frame.ts`, `pipeline.ts`, `src/features/scan/WizardScreen.tsx`, `src/features/calibration/*` |
| VER | Verification loop (scan the print, measure drift, propose fix) | yes | `src/domain/verification/verificationMath.ts`, `src/features/scan/VerifyScreen.tsx` |
| PRE | Preflight rules engine | rules | `src/domain/preflight/*`, `messages.ts` |
| EXP | PDF/PNG export writers | no | `src/services/pdf/*`, `src/services/image/canvasOps.ts`, `exportPages.ts` |
| OUT | Save / share / print delivery | detection | `src/services/print/*` |
| DOCS | Document studio + passport | light | `src/features/editor/DocumentsScreen.tsx`, `src/domain/documents/layout.ts`, `models/documentJob.ts` |
| BATCH | CSV batch + text/QR overlays | rules | `src/domain/batch/*`, `src/features/editor/BatchSheet.tsx`, `src/lib/qr.ts` |
| DATA | Storage, autosave, versions, backup, quarantine | no | `src/services/storage/*` |
| PWA | Offline shell, install, update | no | `src/sw.ts`, `src/app/pwa.ts`, `InstallScreen.tsx` |
| LOCK | Screen lock + privacy shield | no | `src/services/lock/index.ts`, `src/app/PrivacyShield.tsx`, `features/settings/PrivacySection.tsx` |
| HOME | Onboarding, dashboard, journal, library | light | `src/features/{onboarding,home,library}`, `domain/dashboard.ts`, `journalStore.ts` |
| UX | i18n/RTL, design system, accessibility | no | `src/app/i18n/*`, `src/ui/*`, `DESIGN.md` |
| QA | Tests, e2e, CI, release gates | no | `src/**/*.test.ts`, `e2e/*`, `.github/workflows/deploy.yml` |

### 2.2 The render worker (shared by every pixel job)

`src/services/image/render.ts` runs one module worker (`render.worker.ts`) with a **single FIFO queue**:
one job at a time, at most one decoded image and one canvas alive. Job kinds: `raster`, `text`,
`scan` (`sheet` | `quality` | `enhance` | `cards`). If the worker or `OffscreenCanvas` is missing it
falls back to the main thread. There is no cancellation, no progress, no priority. A long job
(enhancing a 12 MP photo) blocks a short one (grading a thumbnail).

---

## 3. Foundations (Phase 0 — build before any "smart" upgrade)

Rationale: every vision system today is tested only on synthetic images drawn by the tests
themselves. Synthetic tests prove the code does what the author imagined, not that it works on a
real phone photo of a real card under a real lamp. Upgrading vision without a measuring stick is
guessing. Phase 0 builds the measuring stick and the shared tools.

### F1 — Evaluation harness and private corpus

What: a local, offline benchmark that runs every vision engine on a corpus of labelled inputs and
prints metrics. Two corpora:

1. **Synthetic-realistic corpus (in git).** A generator (`scripts/corpus/generate.ts`, Node + the same
   pure domain code) that renders card-like rectangles with: rounded corners (3.18 mm radius, ISO/IEC
   7810 ID-1), holograms simulated as high-frequency texture, white cards on white lids with only a
   1–2 px soft shadow, JPEG compression at quality 60–95, scanner noise (Gaussian σ 1–4), uneven
   illumination (linear + radial gradients), rotations −15°…+15°, touching and nearly touching cards,
   dust specks and hairs, page edges visible, dark open-lid backgrounds. Ground truth (exact rectangles,
   sizes, angles) comes from the generator. Fixed seeds, so results are reproducible.
2. **Owner corpus (never in git, N7).** The owner scans real documents with their own printers into a
   folder outside the repo, then labels them once with a small local labelling page
   (`/dev/label`, only in the `test-e2e`/dev build) that saves a sidecar JSON per file
   (`{ cards: [{ corners: [[x,y]×4] }], dpi, device, notes }`). Corners are clicked at high zoom.
   The harness reads the folder path from the command line: `npm run eval -- --corpus ~/TibaeatiCorpus`.
   Reports contain only numbers, never pixels.

Harness: `scripts/eval/run.ts` (Node, uses `@napi-rs/canvas` **or** decodes with `sharp`? — decision
in ADR-0002; whichever already decodes JPEG/PNG/PDF pages in Node with the fewest native pieces).
Each engine exposes a pure entry point taking RGBA + metadata, so the harness calls the same code
the worker calls. Output: `eval-report.json` + a Markdown table, committed for the synthetic corpus
(regression baseline) and kept local for the owner corpus.

Acceptance: `npm run eval` runs in < 2 min on the synthetic corpus; CI runs it and fails when a
metric regresses beyond its tolerance (§6).

### F2 — Vision core (`src/domain/vision/`)

Today the same primitives are re-implemented per feature: Sobel and morphology in `cards.ts`, a
row/column darkness profile in `frame.ts`, box-filter downscale in `luma.ts`, gradient tests in
`quality.ts`. Consolidate into one tested module, then make every engine use it:

| File | Contents |
|---|---|
| `image.ts` | `Gray`/`RGBA` typed views, `toLuma` (Rec.601, as today), integral image, box blur via integral image, separable Gaussian |
| `edges.ts` | Sobel/Scharr gradients (magnitude + direction), Canny (non-max suppression + hysteresis) |
| `morph.ts` | binary dilate/erode/open/close (the O(n) sliding-sum version from `cards.ts`), hole fill |
| `regions.ts` | connected components with stats, boundary tracing (Suzuki–Abe style contour following, not "boundary pixels" as today) |
| `geometry.ts` | convex hull, polygon area, rotating-calipers min-area rect, Douglas–Peucker, line fit (total least squares), line intersection |
| `homography.ts` | normalised DLT 4-point and n-point (least squares), apply, invert; RANSAC wrapper |
| `resample.ts` | bilinear and **Lanczos-3** sampling, warp by homography or rotation, in tiles |
| `threshold.ts` | Otsu, Sauvola (adaptive) |

Every function has unit tests with hand-computed cases. No DOM. Engines move onto it one at a time,
each move proven by the F1 baseline staying identical or better.

### F3 — Worker pool with cancellation, progress and priority

Replace the single FIFO in `render.ts` with a small scheduler:

- Two queues: `interactive` (thumbnails, grading, detection on overviews) and `bulk` (exports,
  native-resolution extraction, enhancement). Interactive jobs run first.
- Pool size: 1 worker on devices reporting `navigator.deviceMemory ≤ 4` or unknown (iOS reports
  nothing), 2 otherwise. Memory, not cores, is the limit on phones.
- Every job takes an `AbortSignal`; the worker checks it between tiles/rows and throws `AbortError`.
- Progress: jobs may post `{ id, progress: 0…1 }` messages; `enqueue` exposes `onProgress`.
- Transfer, do not copy: `ArrayBuffer`/`ImageBitmap` are passed in the transfer list.
- The main-thread fallback stays (Safari versions without `OffscreenCanvas` 2D in workers).

Acceptance: a unit test with a fake worker proves ordering, cancellation and fallback; an e2e test
cancels a scan extraction mid-way and starts another without leaks (`rasterStats().peakCanvasPixels`
does not grow).

### F4 — One pixel budget

One module, `src/services/image/budget.ts`, owns: per-canvas cap (12 MP default, 16 MP only on
devices that pass a one-time probe that allocates a 16 MP canvas and reads back one pixel), decode cap
(`MAX_DECODE_PIXELS` 24 MP today), and tile size (2048²). Every caller (`placement.ts`,
`cardScan.ts`, `scanOps.ts`, `raster.ts`) asks it. Removes today's 12 vs 16 MP inconsistency.

### F5 — Decision gate: on-device ML runtime (ADR-0003)

Some upgrades (FACE, DOCSCAN quad detection fallback, background segmentation) may need a learned
model. Rules: model and runtime are static files on our own origin, lazy-loaded the first time the
feature is used, then precached; total extra download per feature ≤ 2.5 MB gzip; runs on iPhone in
< 300 ms per image. Candidates to **measure, not assume**: (a) classical CV only (Viola–Jones-style
cascade such as a pico.js-type detector, tiny); (b) a small face detector exported to ONNX run with
onnxruntime-web WASM; (c) TensorFlow.js WASM backend with a BlazeFace-class model; (d) MediaPipe
Tasks Vision WASM. The ADR records measured gzip size, cold-start time and accuracy on the F1 corpus
on an iPhone, then picks one. If none meets the budget, the feature stays classical. Sizes in this
paragraph are deliberately not quoted: they must be measured.

### F6 — Engine versions and safe fallback

Each smart engine is registered with a version (`cards@2`, `frame@2`, …). A local setting (Settings →
Advanced → "Detection engine": automatic / previous) lets the owner fall back to the previous engine
for one release after a new one ships. The fallback is deleted in the following release (no
permanent dual paths). The engine version used is stored with any persisted result
(e.g. a calibration records `frame@2`), so a bad engine can be traced.

### F7 — Contracts, ADRs and docs hygiene

- `docs/contracts.md` lists every persisted shape with its version; each plan item that touches one
  names the migration.
- ADRs: 0002 (Node image decoding for eval), 0003 (ML runtime), 0004 (fiducial marker design),
  0005 (colour calibration scope), 0006 (at-rest encryption, if accepted).
- `ARCHITECTURE.md` gains the vision core and the scheduler.

---

## 4. Systems

Each section follows the same template: **What it is · How it works now · Weaknesses · Upgrade ·
After the upgrade (user view) · Build steps · Proof · Risks.** Build steps name files and functions;
"new" means a new file.

### 4.1 SCAN — Card extraction from scanned files (1.2.0 → 2)

**What it is.** The "Scanned file" section. The user scans any number of cards on a flatbed with the
printer's own app, picks the PDF (or images) and gets one file per card side, at the scan's
resolution, plus optional front/back pairing and a print project.

**How it works now.**
1. `openScanSource` (`cardScan.ts`) opens each file. PDFs: `validatePdf` (≤ 50 MiB, ≤ 100 pages, not
   encrypted), native dpi per page from the largest image XObject (`pdfNativeDpi`: pixels over the
   page's longest side), vector pages treated as 600 dpi. Images: size from the header; physical size
   **assumed** by taking the short side as 210 mm (A4).
2. Overview: page rendered at min(200 dpi, native, 4.5 MP) → PNG → render worker `findCards`.
3. `detectCards` (`domain/scan/cards.ts`): background = median RGB of a 1.5 % border band; foreground =
   colour distance > 30 OR Sobel |gx|+|gy| > 48; closing with radius 1.2 mm; hole fill; 1 px erosion
   (removes the Sobel halo); 4-connected components; boundary pixels → convex hull → rotating
   calipers min-area rectangle; filters: min side 15 mm, < 90 % of page, hull/rect ≥ 0.8; pieces that
   measure 2–3 standard cards side by side are split; reading order rows then x.
4. Extraction: rectangle → mm; if it matches a standard size (ID-1 85.6 × 53.98, housing 90 × 60,
   tolerance max(2 mm, 4 %)) the crop size is snapped to the exact standard around the detected
   centre; region rendered from the source at native dpi (≤ 1200 dpi, ≤ 16 MP), deskewed once with
   canvas `imageSmoothingQuality: 'high'`, pure integer crop below 0.1°.
5. Pairing: pages in pairs (fronts, backs), greedy nearest neighbour on mirrored position (x or y).
6. Output: PNG with pHYs, JPEG q 0.95 with JFIF density, PDF at physical size with the PNG embedded;
   ZIP for "save all"; "create print project" stores PNGs and builds a unified/housing/mixed project.

**Weaknesses.**
- W1 Edge accuracy is limited by the 200 dpi overview: ±1 overview px = ±0.13 mm in position and the
  angle from a hull edge; there is no sub-pixel edge fit at native resolution.
- W2 Rounded corners: the min-area rectangle of a rounded card is right only because the corners
  are inside the straight edges' extensions; a chipped or bent card skews the hull.
- W3 Touching cards are split only when they form an exact 2× or 3× standard block. Overlapping
  cards, or a card touching a non-card object, become one piece.
- W4 No manual correction: a missed card cannot be added; a wrong box cannot be adjusted.
- W5 White card on white lid relies on a faint shadow passing a Sobel threshold of 48; scanners with
  strong lid lighting may produce no edge at all.
- W6 Loose images: the A4 assumption is wrong for photo scanners, Letter glass, or cropped scans;
  JFIF/pHYs density is not read. EXIF orientation with `createImageBitmap` crop rectangles is
  ambiguous across browsers.
- W7 Each card from an image source decodes the whole image again (`createImageBitmap(file, sx…)`).
- W8 Deskew quality depends on the browser's resampler (Safari and Chrome differ).
- W9 Upside-down cards are not detected; the initial quarter turn only makes portrait pieces landscape.
- W10 Detection runs on the overview only; text-heavy backgrounds (a printed page under the cards)
  produce false pieces.

**Upgrade (cards@2).**
- U1 **Two-stage geometry.** Stage A (as today) finds candidate pieces on the overview. Stage B, per
  candidate, renders a margin region at 300 dpi (or native if lower) and fits each of the four sides:
  sample gradient maxima along ~60 normals per side, reject outliers with RANSAC, fit a line with total
  least squares, intersect lines → four sub-pixel corners. The card is then a general quadrilateral,
  not a rectangle; extraction uses a homography warp (handles slight perspective from document cameras
  and the non-flat glass edge). Rounded corners never influence the fit because samples skip the first
  and last 4 mm of each side.
- U2 **Lanczos-3 deskew in the worker** (`vision/resample.ts`), tiled, deterministic on every browser.
- U3 **Density-aware images.** Read JFIF density / pHYs / EXIF XResolution in `decode.ts`
  (`probeImageBytes` already parses headers); fall back to the A4 assumption only when absent, and show
  the assumed size so the user can correct it (a size field "scan width in mm").
- U4 **Decode once per page.** For image sources, decode the page once in the worker (oriented), keep it
  as tiles for the page's extractions, release after the last card of the page.
- U5 **Better splitting.** For a merged piece, compute convexity defects of the contour; deep defect
  pairs define cut lines; accept a cut only if both halves pass rectangularity ≥ 0.9. Keeps the
  standard-block split as a first try.
- U6 **Manual edit mode.** On the page overview: drag any corner of a detected box; long-press/drag
  to draw a new box; tap to delete. Edits feed stage B (refit near the user's corners) unless the user
  locks "use exactly my corners".
- U7 **Background suppression.** Text-like pieces (high edge density, low colour uniformity, aspect far
  from any standard) are flagged "probably not a card" and unticked by default rather than shown as
  cards.
- U8 **Orientation hint (optional, gated by F1 metrics).** For standard Iraqi cards, estimate which way
  is up from layout cues (e.g. the photo region's position on the unified card front, the MRZ-like
  text band on backs) using cheap features. Ships only if it is right ≥ 97 % on the owner corpus;
  otherwise the user rotates (today's behaviour).
- U9 Export options: "trim rounded corners to transparent" (PNG only), and "add 1 mm white margin".
- U10 Statistics in the UI: per card, measured size vs standard (e.g. "85.62 × 53.97 mm, standard
  ID-1 ✓"), detected angle, dpi.

**After the upgrade (user view).** Same flow; boxes hug the real card edges even on a slightly tilted
document-camera shot; a missed card is added with one drag; nothing has to be cropped again in another
app.

**Build steps.**
1. Move primitives to F2 (`vision/*`), make `cards.ts` call them; F1 baseline unchanged.
2. `vision/edges.ts` side-fit (`fitSide(gray, roughLine, opts) → Line`), `cards.ts` `refineQuad(region, roughRect) → Quad`; unit tests on synthetic edges with known sub-pixel positions (target ≤ 0.1 px error at σ = 1 noise).
3. Worker job `cards.refine` (`scanOps.ts`), `cardScan.ts` stage B, homography warp via `vision/homography.ts` + `resample.ts` (tiled, abortable, F3).
4. `decode.ts` density read; `cardScan.ts` image path uses it; UI shows assumed size + correction field.
5. Decode-once tiles for image sources.
6. Convexity-defect split.
7. `ScannedScreen` edit mode: SVG overlay with draggable corner handles (pointer events, 44 px hit
   targets, keyboard nudge with arrow keys for accessibility), add/delete; state in the screen
   (`Piece` gets `quad` and `manual`).
8. Text-like piece classifier (features: edge density, colour variance, aspect); unticked by default.
9. Orientation hint behind F6 flag, only after F1 proves it.

**Proof.** Synthetic corpus: corner error p95 ≤ 0.15 mm at 300 dpi, angle error p95 ≤ 0.05°, recall
≥ 99.5 %, false pieces ≤ 0.5 %. Owner corpus: same targets ±50 % until 30+ labelled scans exist.
e2e: edit mode adds and moves a box; extraction of an image with JFIF 300 dpi reports 300 dpi.

**Risks.** Stage B doubles render work (mitigated: 300 dpi region is ~1 MP per card). Homography from
four fitted lines is unstable when a side is very short or occluded → fall back to the min-area
rectangle when the fit residual is high.

### 4.2 IMP — Image import pipeline

**What it is.** Everything between "user picked a file" and "a blob is stored": size checks, decode,
EXIF orientation, HEIC handling, duplicate detection, PDF expansion.

**How it works now.** `importFiles` (`useProjectEditor.ts`): PDFs are expanded into one lossless PNG per
page at native dpi (`pdfPagesAsImages`, vector pages 600 dpi, 16 MP cap); files sliced to
`MAX_PICKED_IMAGES` = 60; SHA-256 of the file bytes for duplicates; size via `probeImage` (header
parse, EXIF orientation) or a real decode; stored with `store.blobs.put` (images ≤ 80 MiB, allow-listed
extensions). `decodeImage` downsizes above 24 MP. HEIC decodes only where the browser can (Safari).

**Weaknesses.** Duplicate detection by file hash misses the same photo re-encoded; a 16 MP PNG per
PDF page is large in IndexedDB; HEIC on Chrome/Windows fails with a generic error; no feedback while a
large PDF expands; `MAX_STORED_IMAGE_DIMENSION` (8000) is declared in `constants.ts` but import does not
enforce it consistently (verify).

**Upgrade.**
- Perceptual duplicate hint: 64-bit dHash on a 9×8 luma grid; near-duplicates (Hamming ≤ 6) produce
  "This looks like the same photo as card 3 — keep both?" instead of silently storing two.
- Storage format choice for expanded PDF pages: PNG when the page is mostly flat colour (lossless is
  small), JPEG q 0.95 when photographic (size estimate from a 256 px probe encode). Dpi written into
  either (`lib/dpi.ts`).
- Clear HEIC message with a one-tap path: "This browser cannot open HEIC. On iPhone: Settings → Camera
  → Formats → Most Compatible, or share the photo as JPEG."
- Progress for PDF expansion (F3 progress) and cancel.
- Enforce one decode/store dimension cap from F4 with a visible "reduced from X to Y px" note.

**Proof.** Unit tests: dHash stable under re-encode (q 70–95) and resize; distinct for different
synthetic cards. e2e: importing the same image twice re-encoded shows the duplicate prompt.

### 4.3 QUAL — Quality grading

**What it is.** A grade a–d for each imported image; c and d raise a non-blocking preflight warning
and suggestions.

**How it works now.** `analyzeQuality` (`quality.ts`) on a luma grid ≤ 320 px: sharpness = variance
(as in the Swift app), exposure from mean luma (ideal 0.35–0.72), edge coverage from neighbour
differences > 24 on a 3-px lattice; combined = 0.62·sharpness + 0.26·exposure + 0.12·edges; grade
thresholds 0.18 / 0.34 / 0.55.

**Weaknesses.** One global number: a sharp border with a blurred face still scores well. 320 px cannot
see fine blur on a 4000 px photo. Variance rewards noise. No glare, no motion-blur, no JPEG-artefact,
no "too low resolution for the card size" check (resolution is checked separately by preflight dpi).
Thresholds were inherited, never measured on real data.

**Upgrade (quality@2).**
- Tile map: grade on a 1024 px grid in 8×8 tiles; report the worst 25 % of content tiles (tiles with
  edges), so a blurred face region fails the image.
- Sharpness = variance of the Laplacian normalised by local contrast (noise-robust), plus
  edge-width estimate (10–90 % rise distance across strong edges) converted to mm at the card's print
  size: "edges blur over 0.4 mm" is a meaningful threshold.
- Glare: connected regions of near-saturated pixels (all channels > 250) larger than 1 % of the card.
- Motion blur: anisotropy of gradient directions in sharp-poor tiles.
- JPEG blockiness: 8×8 boundary discontinuity ratio.
- Output: grade + specific reasons with fixes ("glare on the left — tilt the card or turn off the
  flash"). Thresholds fitted on the owner corpus labelled good/bad (F1).

**Proof.** Synthetic: blur kernels of known width are ranked monotonically; glare blobs found. Owner
corpus: grade agrees with the owner's good/bad label ≥ 90 %.

### 4.4 ENH — Enhancement

**How it works now.** Fixed filter (port of CIColorControls + CIUnsharpMask): saturation 1.06,
contrast 1.14, unsharp intensity 0.32 σ 2, on ≤ 12 MP, output JPEG 0.95. Before/after sheet; original
kept.

**Weaknesses.** Same filter for every photo: makes good scans worse (over-sharpened holograms), cannot
fix a yellow lamp, shadows or a grey background.

**Upgrade (enhance@2), each step measured and individually skippable:**
1. White balance: grey-world on pixels classified as background/paper (high lightness, low chroma);
   clamp the correction to ±15 % per channel.
2. Illumination flattening: divide by a heavily blurred luma (σ ≈ 1/8 of the short side) for phone
   photos only (detected by uneven background), never for flatbed scans.
3. Levels: per-channel 0.5 %/99.5 % percentiles mapped to 0/255 with a clipping cap.
4. Adaptive sharpening: amount from the QUAL edge-width (none if already sharp).
5. Optional denoise: edge-preserving (guided filter) when QUAL noise is high.
Output stays non-destructive; the sheet shows which steps ran ("white balance, shadows removed").

**Proof.** Synthetic: colour cast of known amount is removed within ΔE00 ≤ 3 on neutral patches;
gradient illumination flattened to < 5 % variation. Owner corpus: blind A/B preference by the owner.

### 4.5 DOCSCAN — Camera document scanner (new)

**What it is.** Take a photo of a card or passport page with the phone camera and get a flat,
correctly sized image, as if scanned. Planned in `PLAN.md` D13 (manual 4-corner crop) but not built.

**Design.**
1. Capture: `<input type="file" accept="image/*" capture="environment">` (works on iOS without
   camera permissions UI). Live camera (`getUserMedia`) is a later option, not needed for v1.
2. Auto quad: downscale to 800 px; Canny (F2); contours; polygon approximation (Douglas–Peucker);
   candidate quads that are convex with angles 60°–120° and area ≥ 15 % of the image; score by
   edge support along sides and by aspect closeness to the chosen template (ID-1 1.586, housing 1.5,
   passport page 125/88). Fallback when no quad: the SCAN detector on a background-colour mask.
3. Manual adjust: four corner handles with a magnifier loupe (iOS-style) under the finger; snapping
   to strong edges within 12 px.
4. Warp: homography to the template's exact aspect at the target dpi (300, 600), Lanczos-3, tiled.
5. Size truth: the template defines the physical size (the photo has no scale); the user picks the
   template (or it is the slot being filled).
6. Then the normal pipeline: quality grade, optional enhance, store.

**Where it appears.** Every "scan" button that today only opens the camera (`CardViews.tsx` picker
with `capture`, `DocumentsScreen.tsx` scan button) routes through the scanner sheet.

**Proof.** Synthetic: random perspective (up to 25° tilt) of a textured card; warped result matches the
original with corner error ≤ 1 % of the short side. e2e: scanner sheet shows four handles, moving one
changes the result.

**Risks.** Glossy cards reflect; low-contrast backgrounds (card on white paper). Mitigation: on-screen
tips, the manual handles, and QUAL glare detection after the warp.

### 4.6 FACE — Personal photo framing and compliance

**How it works now.** `PhotosScreen.tsx` uses `FaceDetector` when the browser has it (not iOS Safari);
otherwise the default framing; `suggestedPhotoPlacement` scales so the face is 0.42 of the photo
height (Swift default), clamped ×1–×4. Ten 30 × 40 mm photos on A4.

**Weaknesses.** On iPhone (the main device) there is no face detection at all.

**Upgrade.**
- Face detector chosen by ADR-0003 (F5) with eye landmarks if available.
- Framing to the target rule (face height ratio and eye line) with roll correction from the eye
  line, so a tilted head is levelled.
- Compliance hints (not blocking): face too small/large, head cut off, eyes not level > 3°,
  background not uniform (variance of the region outside an ellipse around the face), strong side
  shadow (left/right luma difference).
- Optional background whitening is **out of scope** unless F5 finds a segmentation model inside the
  budget; classical background replacement around hair is not good enough and would look fake.

**Proof.** Owner corpus of portraits (owner's own, stays local): face box IoU ≥ 0.8 vs labels;
framing within ±5 % of target ratio.

### 4.7 EDIT — Card editor and placement

**How it works now.** Per card, front/back image with placement (offset, scale, rotation), smart fit,
pan/zoom/rotate with pointer and keyboard, grid, project undo/redo (50 steps), autosave 500 ms.

**Upgrade.**
- "Auto-crop to card" on import: when an imported photo contains one card (SCAN/DOCSCAN detector finds
  exactly one piece ≥ 50 % of the image), offer "Crop to the card" which runs the DOCSCAN warp. This
  removes the most common manual task.
- Snap guides: snap the image's detected card edges (if any) to the template edges.
- Show effective dpi live while zooming (exists in preflight; surface it in the adjust sheet).
- Side swap and "apply this back to all cards" already exist in bulk actions (verify); add
  "duplicate card".

### 4.8 LAYOUT — Layout engine

**How it works now.** `buildLayout` (`domain/layout/engine.ts`): integer µm, templates from
`LOCKED_TEMPLATES`, A4 2×4 by default, margins (presets), gaps (6 mm default), mixed mode fills
unified first then housing in RTL flow, capacity per sheet from `a4Capacity`; never scales a card.

**Upgrade.**
- Capacity optimiser: for a paper and margin choice, try both card orientations and mixed rotations
  per row; pick the arrangement with the most cards per sheet that keeps all gaps ≥ the minimum
  needed for cutting (configurable 0–10 mm). Report "9 per sheet instead of 8" when it wins.
- Card-printer output mode: each side as its own page at exactly 85.6 × 53.98 mm (or 90 × 60) for
  PVC card printers and for print shops; no marks, optional bleed.
- Bleed option for artwork that reaches the edge (extend the image 1 mm beyond the cut line).
- Cut guides: corner crop marks exist; add optional full-length cut lines outside the cards.

**Proof.** Property-based tests (fast-check, ADR for the dev dependency): for random papers/margins,
no two slots overlap, every slot is inside the printable area, every slot has the exact template size.
Golden tests stay byte-identical for existing layouts.

### 4.9 DUPLEX — Back registration

**How it works now.** The back of each sheet is derived from the front rectangles by mirroring across
the binding edge's axis (`duplex.ts`); per-printer calibration (offset X/Y, scale X/Y) is applied to
the back; `registrationStatus` reports digital exactness.

**Upgrade.** A full affine per printer (adds rotation/skew, which the verification loop can now
measure, see VER) stored as an optional field with a migration; default identity, so existing
calibrations stay valid. Applied in `applyCalibration`; preflight shows the residual expected error.

### 4.10 PRN — Printer profiles and output optimisation

**How it works now.** ~23 built-in profiles grouped by brand (`profiles.ts`), each with a recommended
margin preset; `optimizeOutput` picks dpi and margin preset from paper and card count with a few
hard-coded rules (e.g. Brother DCP-T720DW with ≥ 8 cards → print-safe preset, ≥ 450 dpi). Multiple
saved printers, each with its own measured calibration.

**Upgrade.**
- Printer-independent "custom printer" profile built entirely from measurements (the user's printer is
  not in the list — the common case with many users).
- Measured printable area: the calibration sheet adds edge rulers so the user reads (or the wizard
  measures) the real unprintable margin per side; the optimiser uses it instead of presets.
- Per-printer tone curve (see 4.11 COLOR).

### 4.11 COLOR — Tone/colour calibration per printer (new)

**What it is.** Printers darken or tint differently; ID photos come out too dark on many inkjets.

**Design.** A test page with a 21-step grey wedge and 6 colour patches, printed, then scanned with the
printer's own scanner (scanner preferred; phone photos only with the fiducial sheet and a warning).
The scan is located with the fiducials (4.12), patches sampled (median of the inner 60 %), and a
per-channel monotone 1D curve (isotonic regression, 256 entries) computed so that the printed result
matches the target values. The curve is applied at export time to raster artwork only (never to the
calibration sheet itself), stored per saved printer (migration). Default off; preview shows
before/after.

**Honest limits.** A curve cannot fix a missing ink or a paper change; the plan says so in the UI and
stores the paper type with the curve.

### 4.12 CAL — Calibration sheet and auto-calibration wizard

**How it works now.** The sheet PDF (2 pages, rulers, a 100 × 150 mm reference frame). The wizard
reads a photo/scan of the printed sheet: luma grid ≤ 640 px, `detectFrame` finds the frame as the
bounding box of rows/columns that are ≥ 35 % dark (pixels < 96), then the solver turns the frame's
pixel size into a scale correction with a confidence threshold. Existing X/Y offsets are kept
(D11). Accepts PDF scans (1.1.0).

**Weaknesses.** Axis-aligned bounding box only: no rotation, no perspective; a phone photo taken at a
slight angle produces a wrong scale. The image's own px/mm is unknown for photos, so a scale can only
be relative (frame width vs height), and absolute scale from a phone is impossible without a reference.

**Upgrade (frame@2, fiducial sheet v2).**
- Sheet v2 adds four fiducial markers (ArUco-style 4×4 bit squares, IDs 0–3, 12 mm, ADR-0004) at
  known positions near the frame corners, plus a centre marker; the 100 × 150 frame stays for human
  ruler checks.
- Detection: adaptive threshold (Sauvola), square candidates from contours, decode bits, identify
  marker IDs, refine corners to sub-pixel (gradient line fit). Homography from the 16+ marker
  corners (n-point DLT + RANSAC) maps the photo to sheet millimetres → perspective removed.
- Measurement: the printed marker positions vs their nominal positions give scale X, scale Y, offset,
  rotation and skew of the printer's output, with residual error as confidence.
- Absolute scale from a phone photo is still impossible without a known physical reference on the
  photo. Solution: the user places a real ID-1 card (85.60 mm, ISO-guaranteed) on the sheet inside a
  marked box; SCAN refinement measures its edges in sheet-mm. Flatbed scans need no card (dpi known).
- Sheet v1 photos remain readable by the old detector during one release (F6), then v1 detection is
  deleted.

**Proof.** Synthetic: printed-sheet renders with known scale (±2 %), rotation (±3°), perspective (up
to 20°), noise and JPEG; recovered scale error ≤ 0.05 %, offset ≤ 0.1 mm. Real: owner prints and scans
on 2 printers, compares with a steel ruler.

### 4.13 VER — Verification loop

**How it works now.** The user prints the test sheet duplex, scans front and back, the app measures
the back's drift from the front, proposes a correction (affine model in `verificationMath.ts`:
A_C(x) = S_C·(x − c) + c + t_C), passes safety gates (confidence, offset and scale confirmation
limits), and applies it to the active printer.

**Upgrade.**
- Uses the fiducial detector (4.12): many point pairs instead of one frame → least-squares affine
  with residuals and a 95 % confidence interval per parameter.
- History: every verification run stored per printer (date, engine version, measured drift,
  applied correction) → a drift chart and "your printer drifted 0.4 mm since last month".
- Two-run convergence: after applying, the user is asked to run once more; the app reports the
  residual and stops proposing changes below 0.15 mm.
- Front/back through-light check for single-scan users (hold to a window) is **not** planned:
  unreliable.

### 4.14 PRE — Preflight

**How it works now.** 13 rule keys (missing files, no images, layout empty, registration exact,
template locked, ideal resolution, mixed sequence, actual size, one-sided, low resolution, calibration
applied/needed, image quality) plus export geometry and registration drift; blocking vs warning;
export is refused while a blocking issue exists.

**Upgrade.** New rules, each with a fix action button:
- Content in the safe area: text/face pixels (edge density) within 2.5 mm of the cut line.
- Kind mismatch: image aspect differs from the template by > 3 % (probably a housing card in a
  unified slot).
- Front/back look swapped (only if FACE/orientation cues are reliable; gated by F1).
- Same image on front and back of one card.
- Colour curve active but paper changed (COLOR).
Rule results link to the card and side ("Card 3 back") and the fix opens the right sheet.

### 4.15 EXP — Export writers

**How it works now.** `exportProjectPdf` writes pages at the exact paper size, artwork rasterised in
the worker at the chosen dpi (150/300/450/600) within the 12 MP budget, JPEG for artwork, crop and
registration marks as vectors, front then matching back; PNG page export; documents pass PDF pages
through as vectors; text overlays rasterised at 600 dpi (Arabic shaping by the browser).

**Upgrade.**
- Lossless option: PNG artwork in PDFs when the source was PNG/scan (today JPEG 0.96 always — verify).
- Embed the original image bytes when no transform is needed (placement identity, no crop): zero
  re-encoding.
- Streaming PDF assembly for 200-card projects to cap memory (pdf-lib holds everything; measure first;
  if a 200-card 600 dpi export exceeds ~400 MB on iPhone, split into per-sheet chunks and concatenate).
- Export report: actual dpi per card, reductions applied, file size.

### 4.16 OUT — Save, share, print

**How it works now.** Capability detection by API presence (`capabilities.ts`); one file → download or
share; many → share sheet on installed iOS app, ZIP elsewhere; `needsGesture` outcome when the browser
refuses after a long job, the UI keeps the file and asks for a tap; print via hidden iframe except on
iOS (share sheet).

**Upgrade.** A single "Ready" sheet after any export with the three actions (Save, Share, Print) all
bound to fresh taps, which removes `needsGesture` dead ends everywhere (today handled per screen).
Print guidance tailored to the saved printer (e.g. "Brother: Paper type Plain, Quality Best, Scale
100 %").

### 4.17 DOCS — Document studio and passport

**How it works now.** Templates: passport data page 125 × 88, open passport both ways, driving licence
86 × 54, A4, A5, custom; image and PDF pages (PDF kept vector), rotate, reorder, copies, paper,
margins, gaps, border, preview. Image pickers accept PDFs since 1.2.0. **Crop is specified in SPEC
M11 but not found in the code (verify).**

**Upgrade.** DOCSCAN warp as the import step for camera photos; page crop (rectangle) for images;
"fit passport page from a full scan" = SCAN detector on a passport-sized piece; MRZ zone check (two
44-character lines at the bottom of the data page) used only as a quality cue ("MRZ is cut off"),
never read or stored as text.

### 4.18 BATCH — CSV batch with text and QR

**How it works now.** CSV only (Excel users get guidance), one detected delimiter, quoted fields,
physical error line numbers, 200-row cap; field templates `{name}`, `{seq:0001}`…; QR ECC M UTF-8 with
4-module quiet zone, drawn after the back flip so it stays scannable (D8); text bar fitted with size
steps; tests decode QR with jsQR.

**Upgrade.** XLSX import via a small parser (ADR: fflate already unzips; parse `sheet1.xml` shared
strings only — no formulas, no styles) so owners can paste from Excel/Numbers; live preview of row N;
validation report per row (too long for the bar, QR over capacity) before generation.

### 4.19 DATA — Storage, autosave, backup

**How it works now.** Dexie DB `tibaeati` v1: projects (zod-parsed on every read, bad records
quarantined), bounded previous versions, blobs (allow-listed extensions, 80 MiB images / 50 MiB PDFs),
kv documents with `.corrupt` copy on parse failure, journal; autosave 500 ms with flush on page hide;
backup = ZIP with manifest, every record validated before the first write, limits 1.5 GiB / 20 000
entries; `navigator.storage.persist()` requested.

**Upgrade.**
- DATA-1 Encrypted backup option: AES-GCM 256 with a key from PBKDF2-SHA256 (≥ 600k iterations)
  over a passphrase; format v2 = v1 ZIP encrypted as one blob + a small clear header (version, salt,
  iterations). Restore asks for the passphrase. Plain v1 stays importable.
- DATA-2 Eviction defence: detect not-installed Safari (no `standalone`), show a persistent banner
  "Add to Home Screen or your data may be deleted after 7 days of not using the site"; backup reminder
  every N new projects or 14 days.
- DATA-3 Blob garbage collection: blobs no longer referenced by any project or version are deleted
  after 7 days (two-phase mark/sweep, never during an open editor).
- DATA-4 Storage usage per project in the library.
- DATA-5 (decision, ADR-0006) Optional at-rest encryption of blobs with a key unlocked by PIN or
  WebAuthn PRF where supported. High risk: a forgotten PIN = unrecoverable data. Only with an
  encrypted backup that has its own passphrase. Default off.

### 4.20 PWA — Offline shell and updates

**How it works now.** `src/sw.ts` precaches the whole app at install, reports progress to the first
visit's install screen; update prompt when a new version is deployed; version shown in settings.

**Upgrade.** Lazy ML/model packs precached on first use with a visible download size; update
safety: never activate a new version while an export or autosave is in flight (`waiting` until idle);
offline e2e covering every route after one online visit (exists partly; make complete).

### 4.21 LOCK — Screen lock and privacy shield

**How it works now.** WebAuthn platform credential (Face ID / Touch ID) with a 6-digit PIN fallback
(PBKDF2-SHA256, 210k iterations); UI lock only, data not encrypted, the UI says so; privacy cover when
the page is hidden.

**Upgrade.** Lock after N minutes idle in the foreground (not only on return); blur thumbnails in the
library when "hide in switcher" is on; tie to DATA-5 if accepted.

### 4.22 HOME — Onboarding, dashboard, library

**Upgrade.** Library: search by name (exists per SPEC M12, verify), filter by mode, tags, thumbnails
from the first card; dashboard: printer health (last calibration, last verification drift), storage
status, backup age; onboarding adds "pick your printer or create a custom one" and a 1-minute
calibration path.

### 4.23 UX — i18n, RTL, accessibility, design

**Upgrade.** Audit with axe in e2e for every route (both languages, both themes); 44 px targets
everywhere; focus order in sheets; VoiceOver labels for the corner-handle editors (keyboard nudge
alternative); `prefers-reduced-motion` honoured; Arabic number formatting consistent (the app uses
Latin digits in measurements — keep, state it in DESIGN.md).

### 4.24 QA — Tests and release gates

**Upgrade.** F1 metrics in CI; property-based layout tests; visual regression on key screens
(Playwright screenshots compared with a tolerance, stored per browser); a real-device checklist per
release (iPhone, iPad, Mac) kept in `docs/roadmap/device-checklist.md`; a 200-card 600 dpi export
memory test on WebKit.

### 4.25 SEC — Security

**Current.** CSP and headers on Cloudflare, zip-bomb bounds on backup import, allow-listed blob
extensions, encrypted PDFs refused, test hook absent from production builds (asserted).

**Upgrade.** pdf.js run with `isEvalSupported: false` (verify current setting); Trusted Types policy
for the few `innerHTML`-free paths (assert none exist); fuzz the CSV parser and backup importer with
random inputs (fast-check) for 10k cases in CI; review that no feature puts personal data in URLs or
logs.

---

## 5. Phases (each ends shippable, deployed, tagged)

| Phase | Version | Contents | Depends on |
|---|---|---|---|
| P0 Foundations | 1.3 | F1 harness + synthetic corpus + labelling page, F2 vision core (move, no behaviour change), F3 scheduler, F4 budget, F6 engine versions, F7 ADR skeletons | — |
| P1 Measurement accuracy | 1.4 | CAL frame@2 with fiducial sheet v2, VER on fiducials + history, SCAN cards@2 (U1–U4), Lanczos resampler, DUPLEX affine (migration) | P0 |
| P2 Capture intelligence | 1.5 | DOCSCAN, IMP upgrades, QUAL quality@2, ENH enhance@2, EDIT auto-crop to card, SCAN U5–U7 manual edit | P0, P1 resampler |
| P3 Faces | 1.6 | F5 ADR decision, FACE detector + framing + compliance hints | P0 F5 |
| P4 Output | 1.7 | COLOR, LAYOUT optimiser + card-printer mode + bleed, PRE new rules, EXP lossless + streaming, OUT ready sheet, PRN custom printer + printable area | P1 fiducials |
| P5 Data safety | 1.8 | DATA-1..4, PWA update safety, LOCK idle; DATA-5 only if ADR-0006 accepted | — |
| P6 Polish | 2.0 | DOCS crop + passport from scan, BATCH xlsx, HOME, UX audit, SEC fuzzing, QA visual regression | all |

Rules: a phase does not start until the previous phase's metrics (§6) pass. Inside a phase, items are
committed in the listed order; each item is 1–5 green commits.

---

## 6. Metrics and targets

| Engine | Metric | Target (synthetic) | Target (owner corpus) |
|---|---|---|---|
| SCAN | corner error p95 | ≤ 0.15 mm | ≤ 0.25 mm |
| SCAN | angle error p95 | ≤ 0.05° | ≤ 0.1° |
| SCAN | recall / false pieces | ≥ 99.5 % / ≤ 0.5 % | ≥ 98 % / ≤ 2 % |
| DOCSCAN | auto quad accepted without edit | ≥ 95 % | ≥ 85 % |
| CAL | scale error | ≤ 0.05 % | ruler check ≤ 0.2 mm over 150 mm |
| VER | residual after 2 runs | ≤ 0.1 mm | ≤ 0.2 mm |
| QUAL | agreement with owner good/bad | — | ≥ 90 % |
| FACE | face IoU | ≥ 0.85 | ≥ 0.8 |
| Perf | 8-card A4 600 dpi export on iPhone | — | < 20 s, no tab crash |
| Perf | scanned file, 2 A4 pages, 8 cards | — | < 15 s on iPhone |
| Size | app shell gzip | < 1.5 MB | — |

Targets are hypotheses until P0 measures the current engines; the first eval report may move them.

---

## 7. Risk register

| Risk | Impact | Mitigation |
|---|---|---|
| Owner corpus too small to tune thresholds | engines overfit synthetic data | start labelling in P0; minimum 30 scans before P1 ships; report corpus size with every metric |
| iPhone memory kills tabs during native-dpi work | crashes, lost work | F3 single worker on iOS, F4 budget probe, tiles, autosave before heavy jobs |
| ML model size/latency on iOS | slow first use | F5 gate; classical fallback |
| Fiducial sheet v2 confuses users with v1 prints | wrong calibration | version marker printed on the sheet; detector refuses v1 after the transition release |
| Persisted shape changes (DUPLEX affine, COLOR curves, history) | data loss | migrations + tests (F7), backup before migrating |
| Scope creep: 25 systems at once | nothing finishes | phases, one in-progress item at a time, phase gates |
| Single implementer bandwidth | slow delivery | items small; each shippable alone |
| Legal/ethical: app used to forge IDs | reputational/legal | the app copies the user's own documents; add a one-time notice; never generate document templates from scratch (no "make an ID card" feature) |

---

## 8. Open questions for the owner

1. Which printers and scanners do you and your users have? (Drives P1/P4 test devices.)
2. Will you scan and label ~30 real scans for the private corpus (stays on your Mac)?
3. Is at-rest encryption (DATA-5) wanted, given a forgotten PIN means lost data?
4. Card-printer (PVC) mode: does anyone use one?
5. Priority order of phases P2–P6 if time is short.

---

## 9. Plan management system

### 9.1 Identity and status

Every item has an ID: `<SYSTEM>-<n>` (e.g. `SCAN-U6`, `F3`, `DATA-1`). Status lives in
`docs/roadmap/status.md`, one row per item:

```
| ID | Title | Phase | State | Commits | Metric before → after | Notes |
```

States: `proposed → accepted → in-progress → done` or `rejected` (with reason) or `deferred`.
Only one item is `in-progress` at a time (single implementer).

### 9.2 Review loop (this document's next step)

1. The owner sends this plan + `red-team-prompt.md` to an external AI.
2. The owner pastes the full critique back to the author.
3. The author triages every finding in `docs/roadmap/review-log.md`:

```
| # | Finding (short) | Severity | Verdict | Reason | Plan change (section, version) |
```

   Verdicts: `accept` (plan changes), `partial` (part accepted, rest rejected with reason), `reject`
   (wrong, with evidence: file:line, measurement, or a rule from §1), `verify` (needs a code check or a
   measurement before deciding; becomes a P0 task).
4. The plan is re-issued as v1.1 with a changelog at the top. Findings marked `reject` stay in the log,
   so the same argument is not re-litigated.
5. A second red-team round only if v1.1 changed ≥ 20 % of the items.

### 9.3 Change control after acceptance

- Changing an accepted item's scope = a new row in the review log + plan version bump.
- Decisions that are expensive to reverse (persisted formats, dependencies, marker design) need an
  ADR before code.
- Every phase ends with: metrics report, CHANGELOG entry, version tag, deploy, owner device check.

### 9.4 Definition of done (per item)

Code + unit tests + e2e where user-visible + F1 metrics not regressed + `npm run check` + `npm run e2e`
green + ARCHITECTURE/CHANGELOG updated + deployed + status row updated with before/after numbers.

---

## 10. Weak points the author already suspects (attack these first)

1. Metric targets in §6 are educated guesses; P0 may show the current engines are far off or already
   close.
2. The Node decoding path for F1 (ADR-0002) may differ from browser decoding (colour management,
   EXIF), making eval numbers not equal browser numbers.
3. Fiducial markers make the calibration sheet busier; users who print it on a different paper size
   may scale it ("fit to page") and break every measurement — needs a detectable scale check.
4. COLOR calibration through a consumer scanner measures scanner + printer together; the scanner's
   own response may dominate.
5. The plan assumes one worker on iOS is enough; native-dpi extraction of 20 cards may still be slow.
6. Several "verify" markers (crop in DOCS, search in library, PNG vs JPEG in PDFs, pdf.js eval
   setting, `MAX_STORED_IMAGE_DIMENSION` enforcement) are claims about the current code not yet
   checked line by line.
7. Phase order puts FACE after measurement work; if the owner's users mostly print personal photos,
   that order is wrong.
8. The plan has no explicit budget for the owner's own time (printing, scanning, labelling).
