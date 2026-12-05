# Tibaeati Web — Whole-System Development Plan (v1.1, 2026-11-29)

Status: **v1.1, revised after red-team round 1.** Three independent reviewers attacked v1.0; every
finding is triaged in [review-log.md](review-log.md) (T01–T81). Item state lives in
[status.md](status.md). Nothing below is approved until the owner accepts v1.1.

## Changes from v1.0

- **Calibration redesigned (T01–T08).** v1.0 fitted a homography from printed markers to their own
  nominal positions, which cancels the very printer error it meant to measure. v1.1 has an explicit
  measurement model: marks are measured inside the paper-edge frame, absolute scale comes only from a
  ruler, and scans measure short distances only.
- **New Phase H (hotfixes, v1.2.1):** eight bugs confirmed in the current code, fixed before any
  new feature.
- **Data safety moved from P5 to P0 (T12–T22).**
- **Cut:** at-rest encryption, PVC card-printer mode, bleed / 1 mm margin, mixed-rotation layout
  optimiser, orientation hint, perceptual duplicate hash, scanner-based colour curves, XLSX parser,
  6-DOF duplex affine, the upfront vision library (F2), the 16 MP probe, the two-worker pool, the
  engine-switch setting, the edge-density safe-area rule, "trim rounded corners".
- **Replaced:** colour curve → visual print-and-pick strip; XLSX → paste from Excel/Sheets;
  Node evaluation → evaluation inside Playwright on the real decode path.
- **Added:** manual-duplex printing (Fronts PDF + Backs PDF + flip guide), card quarter-turn rotation,
  fit-to-page detector, B&W copy preset, PII-free diagnostic report, per-OS print guides, kill
  criteria, real-device checklist per phase.
- **Corrected facts** about the current code (§2.2, T60).
- **Phases reordered** by user risk: safety → daily friction → capture → measurement → output.

How to read it: §1 fixed rules · §2 current state (audited) · §3 Phase H hotfixes · §4 foundations ·
§5 systems · §6 phases · §7 metrics protocol · §8 risks · §9 owner questions · §10 plan management ·
§11 suspected weak points.

---

## 1. Fixed rules

### 1.1 Product invariants

| ID | Rule |
|---|---|
| N1 | **Everything runs on the user's device.** No backend, account, relay, helper program, telemetry or runtime CDN. The app itself requests only its own static files from its own origin and sends no user data anywhere. Links the user taps to open official websites (e.g. government photo rules) are allowed; they never carry app data. |
| N2 | **Exact geometry in what the app controls.** Card templates are integer micrometres; cards are never scaled to fit; exported PDF geometry is 1:1. The browser cannot force "Actual size" in the OS print dialog, so physical size is **verified, not promised**: every sheet carries a 100 mm check line, and the app guides the user to check it with a ruler. |
| N3 | Works offline after the first visit, **for every feature**. Anything a feature needs is either in the first-visit precache or downloaded through an explicit, visible step before it is used. |
| N4 | Arabic first (RTL), English second; light and dark. |
| N5 | No data loss: visible save status, autosave, previous versions, one-file backup and restore. |
| N6 | No native app. |
| N7 | Personal documents never leave the device and are never committed to git, not even as test fixtures. |
| N8 | **Intended use:** copying and printing the user's own documents. The app never edits identity fields on a document image and never generates government document templates. Batch text/QR overlays are for the user's own cards and badges, drawn visibly as overlays. |

### 1.2 Platform facts we design for

| Fact | Consequence |
|---|---|
| WebKit kills tabs on total process memory, not on one canvas; canvas area limits also changed across iOS versions | The app budget is **bytes per job** (inputs + scratch + outputs). Per-canvas cap: 12 MP on WebKit and on unknown memory; larger only on desktop Chromium with `deviceMemory ≥ 8`. No probing. |
| Dedicated workers do not inherit a `<meta>` CSP | The full CSP is sent as an HTTP header (`public/_headers`). |
| Safari evicts script-writable storage of a **non-installed** site after 7 days without use; `persist()` is not honoured on iOS | Eviction banner + backup reminder in P0. |
| `capture` on a file input is a hint; iOS may reload the page after the camera | Persist the target before opening the camera; offer "Take photo" and "Choose photo" separately. |
| AirPrint has no odd/even page choice and no driver scale settings | Manual-duplex output as two PDFs; iOS print guide talks only about AirPrint's own options. |
| Desktop Playwright WebKit is not iOS Safari | Real-device checklist before every phase tag. |
| Phone photos have lens distortion and no physical scale | Phone photos are used for relative measurements only (drift, offsets inside a known frame), never for absolute scale. |

### 1.3 Engineering rules

- Layers `app → features → ui/services → domain → lib`. Domain is pure.
- Every step lands green: `npm run check`, `npm run e2e`, commit, push, `npm run deploy`.
- No new dependency without an ADR (gzip size, licence, what it replaces).
- Persisted shapes are contracts (`docs/contracts.md`). Every change ships a migration, a round-trip
  test, and a refusal path for data written by a newer version.
- **A smart feature ships in the same release as its manual correction**, and a wrong automatic
  result must be cheaper to fix than doing the task by hand.
- Vision primitives live in `src/domain/vision/` and are **extracted when a feature first needs them**,
  never written ahead.
- Print-shop options sit behind an "Advanced" disclosure.
- CHANGELOG entries per user-visible change, not per internal refactor.
- Every risky item has a timebox and a kill rule (§10.4).

### 1.4 Who builds

One main thread implements and commits to `main` after each green step. The owner prints, scans and
labels; that time is budgeted in §6.

---

## 2. Current state (source-audited at `c934dd9`, v1.2.0)

Tests: 316 unit + 40 e2e runs green in a local run on 2026-11-29 (CI runs the same commands on push).
Stack: Vite 8, React 19, TypeScript 6 strict, Tailwind v4, wouter, Dexie 4.4.7, zod, pdf-lib,
pdfjs-dist 6.5.438 (lazy import, but precached by the current `globPatterns`), fflate,
qrcode-generator, vite-plugin-pwa (`injectManifest`).

### 2.1 Systems

| ID | System | Main files |
|---|---|---|
| SCAN | Card extraction from scanned files | `domain/scan/cards.ts`, `services/scan/cardScan.ts`, `features/scanned/*` |
| IMP | Image import | `services/image/decode.ts`, `features/editor/useProjectEditor.ts` |
| QUAL | Quality grading | `domain/scan/quality.ts`, `luma.ts` |
| ENH | Enhancement | `domain/scan/enhance.ts`, `features/editor/EnhanceSheet.tsx` |
| DOCSCAN | Camera document scanner | **missing** |
| FACE | Personal photo framing | `features/editor/PhotosScreen.tsx`, `domain/photos/layout.ts` |
| EDIT | Card editor | `features/editor/*`, `model/editorState.ts` |
| LAYOUT | Layout engine | `domain/layout/engine.ts` |
| DUPLEX | Back registration | `domain/layout/duplex.ts`, `models/projectSettings.ts` |
| PRN | Printer profiles | `domain/printers/*`, `models/printerState.ts` |
| CAL | Calibration sheet + wizard | `domain/calibration/*`, `domain/scan/frame.ts`, `pipeline.ts`, `features/scan/*`, `features/calibration/*` |
| VER | Verification loop | `domain/verification/*`, `features/scan/VerifyScreen.tsx` |
| PRE | Preflight | `domain/preflight/*` |
| EXP | PDF/PNG export | `services/pdf/*`, `services/image/canvasOps.ts` |
| OUT | Save / share / print | `services/print/*` |
| DOCS | Documents + passport | `features/editor/DocumentsScreen.tsx` |
| BATCH | CSV batch + overlays | `domain/batch/*` |
| DATA | Storage, autosave, backup | `services/storage/*` |
| PWA | Offline shell, updates | `src/sw.ts`, `app/pwa.ts` |
| LOCK | Screen lock, privacy cover | `services/lock/index.ts`, `app/PrivacyShield.tsx` |
| HOME | Onboarding, dashboard, library | `features/{onboarding,home,library}` |
| UX | i18n, design, a11y | `app/i18n/*`, `ui/*` |
| QA | Tests, CI | `e2e/*`, `.github/workflows/*` |

### 2.2 Audited facts (corrections to v1.0 marked ✗)

| Fact | Evidence |
|---|---|
| ✗ Card placement has **no rotation**: `{scale, offsetX, offsetY}` only | `domain/models/cardImagePlacement.ts` |
| ✗ `swapSides` and `duplicateCard` exist only as reducer cases, no UI | `features/editor/model/editorState.ts:212-240` |
| ✗ Documents image crop **exists** (`fillFrame` + adjust sheet); free-aspect and PDF-page crop do not | `DocumentsScreen.tsx` |
| ✓ Documents mode is on Home again (owner decision 2026-12-05, DOCS-2) | `features/home/HomeScreen.tsx` |
| ✗ 22 printer profiles, not ~23 | `domain/printers/profiles.ts:21-44` |
| ✗ `MAXIMUM_STORED_IMAGE_DIMENSION` is declared and unused | `domain/constants.ts` |
| PDF artwork is always JPEG | `services/pdf/writer.ts` |
| Library name search exists | `features/library/LibraryScreen.tsx` |
| `isEvalSupported` is not set for pdf.js | `services/pdf/raster.ts:20-23` |
| CSP is only a `<meta>` tag; `_headers` sends only `frame-ancestors` | `vite.config.ts`, `public/_headers` |
| Export interleaves front, back per sheet | `services/pdf/export.ts:41-47` |
| Calibration/verification assume an A4 page = image bounds | `domain/scan/pipeline.ts:26`, `domain/calibration/solver.ts:78-79` |
| Render worker: one FIFO queue, no cancel; enhance holds ~20 bytes per pixel | `services/image/render.ts`, `domain/scan/enhance.ts` |
| HEIC dimensions are not probed | `services/image/decode.ts` |

---

## 3. Phase H — hotfixes (v1.2.1, before anything else)

Each: reproduce first (failing test), fix, test stays. All are small.

| ID | Bug | Evidence | Fix |
|---|---|---|---|
| H1 | Restore may abort with `TransactionInactiveError`: `blob.arrayBuffer()` is awaited inside a Dexie transaction | `backup.ts:284-294` → `blobStore.ts:45` | New e2e (Chromium + WebKit) that exports and restores a multi-file backup. If it fails: read all blob bytes before opening the transaction, write in one short transaction. |
| H2 | Save failures are invisible: page-hide flush is fire-and-forget, `saveNow` swallows errors | `autosave.ts:46-53`, `useProjectEditor.ts:226` | Track last persisted revision; show "Saving / Saved / Not saved — retry"; propagate errors; confirm before leaving the editor while a revision is unsaved. |
| H3 | A new printer calibration never reaches existing projects | `draft.ts:59-61` | Compare the applied calibration values too; when they differ, update the project unless its offsets were edited by hand (then offer "Use the printer's new calibration"). |
| H4 | Workers run without CSP; pdf.js eval allowed | `public/_headers`, `raster.ts` | Move the full CSP to `_headers` for `/*`; keep the meta tag for local preview; pass `isEvalSupported: false`. |
| H5 | A 2-page scan PDF picked for the back reads page 1 again | `PhotoPick.tsx:37` | Page choice for multi-page PDFs; a 2-page PDF can fill front and back at once. |
| H6 | Personal photos decode unbounded on the main thread and can make a 16.8 MP canvas | `PhotosScreen.tsx` | Cap by pixels (12 MP) through the shared decode path with the size hint. |
| H7 | Storage-full shown as a generic error; a failed multi-file import leaves orphan blobs | `useProjectEditor.ts:62-64` | Map `QuotaExceededError` → `storageFull` with a link to Storage; delete blobs written by the failed batch. |
| H8 | Stored image dimension cap is dead code | `constants.ts` | Enforce at import (downscale above the cap, keep the original only if under it) or delete the constant; prefer enforce. |

Acceptance: each has a test that fails before the fix. Deploy as 1.2.1.

---

## 4. Foundations (inside P0)

### F1 — Evaluation harness, corpus and protocol

- **Runner:** Playwright test project `eval` (Chromium + WebKit). Pages load fixtures through the
  real browser decode path (`createImageBitmap`, pdf.js) and call the same engine entry points the
  worker calls. Output: metrics JSON + Markdown table. No Node image library.
- **Synthetic corpus (in git):** generated by a script with fixed seeds. Covers rounded corners,
  white-on-white with soft shadows, laminate overhang (two parallel edges), holograms as texture,
  JPEG q 60–95, noise, uneven light, rotation ±15°, touching cards, dust, page edges, blank pages,
  text pages. **Regression guard only, never proof.**
- **Owner corpus (never in git, N7):** files stay in a local folder. A dev-only page `/dev/label`
  opens files via a file input, lets the owner click labels, and **downloads** `labels.json`
  (nothing writes to disk by itself; the page is excluded from production and test builds).
  Label modes are added by the phase that needs them: `cards` (P0), `docscan` (P2), `quality`
  (P2), `verifyPair` (P3), `face` (P3).
- **Protocol:** split by capture device and session, never by random page. One locked holdout set
  that is never used for tuning. Report point estimate + 95 % Wilson interval + n. Minimum before
  any broad claim: 3 capture devices, 2 printers, ≥ 60 card instances; until then results are
  labelled "experimental". Matching rules in §7.

### F3 — Job scheduler

- One render worker (as today) with two priority lanes: `interactive` first, `bulk` second.
- **Cancel = terminate the worker and start a new one.** Works for any synchronous loop.
- Progress messages from long jobs.
- Transfer, do not copy, buffers.
- Main-thread fallback stays.

### F4 — Byte budget

`services/image/budget.ts`: per-canvas cap (§1.2), decode cap (24 MP), tile size, and a
`jobBytes(kind, pixels)` estimate including scratch buffers (enhance ≈ 20 B/px). A job above budget
tiles or downsamples and says so in the result. Every canvas site goes through it, including
`PhotosScreen`, `PhotoPick` and Documents previews.

### F5 — On-device models (decision rule)

Classical CV first. A learned model is considered only if a measured classical baseline fails its
target. Any model must be: own-origin static file; ≤ 2.5 MB gzip; < 300 ms on the oldest supported
iPhone; available offline under N3 (precached, or an explicit "Download offline pack (X MB)" step
with a manual fallback); CSP token `wasm-unsafe-eval` only if the runtime needs it. Decided in an
ADR with measured numbers.

### F6 — Engine version tags

Every smart engine has a version (`cards@2`). Results that persist store the version. No user-facing
engine switch; a bad engine is fixed by revert and redeploy.

### F7 — Contracts and migrations

- `kv` documents (`printers`, `settings`, `journal`) get the same discipline as projects:
  `schemaVersion`, `migrateKvRecord`, and a **newer-version refusal** that keeps the record and shows
  "update the app" instead of resetting to defaults.
- Backup policy: a backup with a newer `formatVersion` is refused with "update Tibaeati on this
  device first"; additive optional fields keep the version.
- Round-trip tests from v1 fixtures for every store.

---

## 5. Systems

Template per system: **now · weaknesses · upgrade · user view · steps · proof · risk.** Only the
parts that changed shape are long.

### 5.1 SCAN — card extraction (cards@2)

**Now.** Overview at ≤ 200 dpi; foreground = colour distance > 30 or Sobel > 48; closing; hole fill;
1 px erosion; components; hull; min-area rectangle; filters; standard-block split; snap to standard
size around the detected centre; native-resolution crop; one-pass deskew. Loose images assume the
short side is 210 mm.

**Weaknesses.** Edge accuracy bounded by the overview; white-on-white misses; laminated cards give
two edges; no manual correction; overlaps merge; scale of loose images is a silent guess; each card
re-decodes an image source; browser-dependent resampling.

**Upgrade.**

1. **Quad editor first (P1, before 2–5).** Tap a page to open a full-screen zoomable editor
   (shared component with DOCSCAN): drag corners with a magnifier loupe, **or** tap a corner then tap
   its new position, **or** use step buttons (WCAG 2.5.7); add a box, delete a box. Edited boxes skip
   automatic refinement unless the user asks for "snap to edges".
2. **Stage A for low contrast:** fit a low-order 2D polynomial to lid pixels (illumination model),
   threshold on the residual relative to local lid noise, link edge gaps up to 5 mm.
3. **Stage B refinement:** at 300 dpi per candidate, sample gradient maxima along normals on each
   side (skipping 4 mm at each rounded corner), keep **both** the outermost and the strongest edge
   candidates per side, fit lines (total least squares + RANSAC), and pick the edge hypothesis whose
   resulting size matches a standard size (ID-1 85.60 × 53.98, housing 90 × 60, laminated variants
   measured in the corpus). Falls back to Stage A when residuals are high.
4. **Scale state:** each source page has `scale: known (PDF page size or confirmed density) |
   assumed`. Assumed scale is shown ("assumed A4 width — change"), with page-size choices. Standard
   snapping is allowed with assumed scale but labelled.
5. **Decode once per page** for image sources, in post-EXIF coordinates (never a sub-rectangle
   `createImageBitmap` on raw JPEG/HEIC).
6. **Resampling:** one Lanczos-3 warp in the worker (`vision/resample.ts`, extracted now), tiled.
7. **Pieces that look like text** are flagged ("may not be a card"), never unticked.
8. **PDF dpi:** exact when one image covers the page (scanner PDFs); otherwise shown as "estimated".

Stated limitations: overlapping cards need a manual box; upside-down cards need one tap.

**Proof.** §7 protocol. Synthetic regression on every commit; owner holdout reported with CIs.
e2e: editor adds and moves a box with tap-only input; scale state shows "assumed" for an image
without density.

**Risk.** Stage B doubles render work (≈1 MP per card at 300 dpi). Kill rule: if Stage B does not
beat cards@1 on the holdout after a 1-week timebox, ship the editor and Stage A only.

### 5.2 IMP — import

HEIC `ispe`/`irot` probing so the decode cap applies; when the probe fails, decode with a size cap;
read JFIF/pHYs density (feeds SCAN scale state); PDF pages expanded as PNG when flat, JPEG q 0.95
when photographic, dpi written; progress + cancel (F3); admission limit on pixel count before storing
(H8). Duplicate detection stays exact-hash only.

### 5.3 QUAL — quality hints (quality@2)

Typed `QualityMetrics { sharpnessMm, noiseSigma, glareRatio, exposureBias, illuminationVariance,
blockiness }` shared with ENH. Tile map at 1024 px; worst quartile of content tiles; noise by MAD of a
Laplacian (Immerkaer); edge width only on the strongest 10 % step edges (soft portrait gradients
ignored); glare = saturated blobs > 1 % of the card. Output: grade + specific reasons + fixes.
Thresholds tuned on the dev split, reported on holdout. Kill rule: if agreement on holdout is not
better than today's grades, keep today's grades and ship only the reasons.

### 5.4 ENH — enhancement (enhance@2)

Each step is a separate toggle with live preview; the original is always kept.

1. White balance only when genuine neutral paper is found **outside** the card (DOCSCAN before
   cropping, or a scan's lid/margin); never from pixels inside a cropped card.
2. "Remove shadow" (illumination) estimated from pixels outside the card quad by a smooth 2D fit;
   gain clamped 0.85–1.25; off by default for flatbed scans.
3. Levels with a clipping cap.
4. Sharpening amount from `sharpnessMm`; none if already sharp.
5. Denoise only when `noiseSigma` is high.
6. **Presets:** "Black-and-white copy" (grey, levels, whiten background) and "Whiten background".

Proof: text/QR still decodes after enhancement; no clipping beyond 0.5 % of pixels; owner blind A/B
on the dev split.

### 5.5 DOCSCAN — camera document scanner (new, P2)

1. Two buttons: "Take photo" (`capture`) and "Choose photo". The target (project, card, side) is
   saved before the camera opens, so a page reload resumes the flow.
2. Auto quad: line segments (LSD-style) → grouped into four-side hypotheses → scored by edge support
   and by **rectified** aspect (computed from the quad with a focal-length estimate) against the
   chosen template. Low confidence → corners pre-placed at a sensible inset, never blocking.
3. Manual: the shared quad editor (5.1-1).
4. Warp to the template at 300/600 dpi, Lanczos-3, tiled. Result is labelled "fitted to the chosen
   template"; the original photo is kept.
5. Then QUAL and optional ENH (illumination estimated from outside the quad, before cropping).

Proof: §7 "accepted without edit" on the holdout; e2e drives the editor with tap-only input.
Kill rule: if auto-quad acceptance stays below 60 % on the holdout after the timebox, ship manual
corners only.

### 5.6 FACE — personal photo hints (P3)

Classical detector first (F5). Framing to the face-height target; roll from the eye line, baked into
a new image (original kept). Hints, not compliance: face too small/large, head cut, eyes tilted > 3°,
background not plain (sampled only in the **upper corner patches**, so hijabs and shoulders are not
counted), strong side shadow. Background replacement out of scope.

### 5.7 EDIT — card editor

- **Quarter-turn rotation** of a side's image (new optional `quarterTurns` in the placement, migration
  default 0).
- Wire existing `swapSides` and `duplicateCard` to the card menu.
- "Crop to the card" on import when exactly one card is detected (uses DOCSCAN warp, P2).
- Effective dpi shown live in the adjust sheet.

### 5.8 LAYOUT

Uniform guillotine-safe layouts only. Add optional full-length cut lines outside the cards
(Advanced). No rotation packing, no bleed, no card-printer mode.

### 5.9 DUPLEX

Stays 4-DOF (offset X/Y, scale X/Y). Nothing new except receiving better measurements from VER.

### 5.10 PRN — printers

- First-class `custom` profile (neutral defaults) with explicit build steps for every module that
  assumes the closed id set (profiles, printer state, wizard, calibration screen, onboarding,
  dashboard, preflight messages, optimiser). P2.
- Per printer: `manualDuplex` flag (default from the profile; user can change) feeding OUT.
- Measured printable area from the sheet's edge rulers (user reads; P3).

### 5.11 COLOR — visual print-and-pick (P4)

Print one strip: a sample portrait and card at 5 brightness/contrast steps (and warm/neutral/cool).
The user looks at the paper and taps the best one. Stored per printer + paper as a small tone
adjustment applied to raster artwork at export. No scanner involved.

### 5.12 CAL — calibration (redesigned)

**Measurement model.**

- Unknowns: printer scale `sx, sy`, printer offset `tx, ty` (printed content relative to the paper
  edges), small printer rotation `θp`.
- Capture: flatbed (nominal dpi, unknown error up to ~0.5 %, paper rotation on the glass) or phone
  (projective warp + lens distortion).
- Observables: printed marks (filled circles at known nominal positions + one orientation mark);
  detected **paper edges** (needs a dark lid / contrasting background — the wizard says so); the
  user's **ruler reading** of printed 150 mm lines.

**What is measured from what.**

| Quantity | Source | Why it is valid |
|---|---|---|
| Absolute scale `sx, sy` | Ruler readings of two printed 150 mm lines (X and Y) typed by the user | Independent physical reference; ±0.5 mm reading ≈ ±0.3 % |
| Offset `tx, ty` | Mark positions relative to detected paper edges, in the paper frame | Distances are ~10–30 mm, so capture scale error contributes < 0.1 mm |
| Fit-to-page / wrong paper | Mark spacing relative to paper size | Fit-to-page shrinks 3–7 %, far above paper and capture tolerance |

Phone photos: the four paper corners define a homography to the nominal paper rectangle (valid
because the paper, not the printed marks, is the reference); marks are then located in paper
coordinates for offsets. Tilt beyond 10° (from the homography) is rejected with "hold the phone flat
above the sheet".

**Gates.** Measured scale beyond ±2 % → refuse: "the sheet looks scaled (Fit to page?). Print at
Actual size / 100 % and try again" (CAL-FIT, P1). Paper size threaded from the chosen printer and
sheet into the solver (CAL-PAPER, P1).

**Proof.** Synthetic renders with known printer and capture transforms: recovered offset error on
holdout. Real: owner prints on 2 printers and measures with a steel ruler; report an uncertainty
budget (ruler, paper, capture, repeatability) rather than a single target.

### 5.13 VER — verification

- Each side's marks are measured relative to **its own paper edges**; the back is mirrored about the
  binding axis; drift = back − front in paper millimetres. The two sides are never normalised onto
  nominal marks.
- Average ≥ 2 printed sheets; report systematic drift and sheet-to-sheet spread separately.
- Apply 75 % of the measured correction; stop proposing below a deadband = max(0.3 mm, 2 × spread).
- History per printer: date, engine version, drift, spread, applied correction.
- A 2-page scan PDF fills front and back (H5).

### 5.14 PRE — preflight

New rules, each with a fix button: image aspect differs from the template by > 3 %; same image on
both sides; overlay (batch text/QR) or user zoom/pan pushes content within 2.5 mm of the cut line.
No pixel edge-density rule.

### 5.15 EXP — export

- **Measure first:** peak memory of 50/100/200-card 600 dpi exports on the oldest supported iPhone.
- Above budget: multi-part PDFs (`part-1.pdf`…) inside a streamed ZIP (fflate `Zip`, level 0). A
  custom streaming PDF writer only if the owner needs one file.
- Lossless artwork (PNG) when the source is lossless; pass-through of original JPEG bytes when the
  placement is identity.
- **Format contract:** PDF artwork dpi as chosen; PNG page export capped by the canvas budget, with
  the effective dpi shown before export ("PNG: 350 dpi; use PDF for 600").
- PDF metadata title generic ("Tibaeati"), not the project name.

### 5.16 OUT — save, share, print

- **Manual duplex (P1):** for printers marked `manualDuplex`, export "Fronts PDF" and "Backs PDF"
  (with reverse order for face-up trays) plus an illustrated flip guide (which edge, which face up).
- Ready sheet after export: on iOS Home Screen one button "Save / Print / Share" with the hint "choose
  Print or Save to Files"; elsewhere three buttons.
- Per-OS print guides (iOS AirPrint, Android, Windows, macOS) focusing on paper size and 100 % /
  Actual size.
- Verify iPadOS detection (`maxTouchPoints`) and route iPad like iPhone if needed.

### 5.17 DOCS — documents and passport

The owner returned the mode to Home (2026-12-05, answer to §9.3). Kept, so: DOCSCAN as import,
preview renders only the visible page (not the whole PDF per edit), free-aspect crop. MRZ position is
a quality cue only; never read or stored.

### 5.18 BATCH

"Paste from Excel / Sheets / Numbers" box (tab-separated, quoted newlines) beside CSV. Live preview
of row N; per-row validation before generation. Long tokens wrap by character when no space fits.

### 5.19 DATA — storage

- **DATA-2 (P0):** eviction banner when not installed (`display-mode: standalone` false on WebKit, or
  `persisted()` false), with "Add to Home Screen / Dock" guide and backup age; reminder after 14 days
  or N new projects.
- **DATA-3 (P0):** blob GC — mark `orphanedAt` (kv map, no Dexie schema change), sweep after 7 days,
  never while any tab holds the editor Web Lock, recheck references in the deleting transaction.
- **DATA-4 (P0):** storage usage per project.
- **DATA-1 (P4): encrypted backup.** PBKDF2-SHA256 (600 000 iterations, 16-byte random salt,
  iteration count capped on read) → AES-GCM-256. The plaintext ZIP stream is split into 4 MiB chunks;
  nonce = 8-byte random prefix ‖ 4-byte chunk counter; AAD = header bytes ‖ chunk index ‖ final flag
  (prevents reordering, truncation and header downgrade). Written to `Blob` parts, never one buffer.
  Restore streams and validates chunk by chunk. Mobile size cap stated in the UI. Plain v1 stays
  importable.
- **Restore streaming:** entries are validated and written in bounded batches (fixes the 1.5 GiB
  in-memory map).
- At-rest encryption: **not planned**.

### 5.20 PWA

- Update activation waits until every open client reports no unsaved revision and no export
  (BroadcastChannel handshake); otherwise the old worker stays.
- `globPatterns` keeps precaching everything needed for N3; any model pack follows F5.
- Offline e2e for every route after one online visit.

### 5.21 LOCK

Privacy cover set synchronously in the `visibilitychange`/`pagehide` handler (DOM class, no React
render); the UI states that iOS may still snapshot in rare cases. Idle lock after N minutes. No
storage encryption.

### 5.22 HOME

Dashboard: printer health (last calibration, last verification drift), backup age, storage status.
Onboarding: pick a printer or "my printer is not listed" (custom, after PRN P2).
**Diagnostic report (P0):** Settings → About → "Copy diagnostic report": app version, browser/OS,
installed or not, storage usage, canvas budget, last 10 error codes. No names, file names or pixels.

### 5.23 UX

Arabic text PNG sized with `TextMetrics` bounding boxes plus padding, with a WebKit screenshot test;
Latin digits wherever measurements and sizes appear (formatter with `-u-nu-latn`); axe on every route
in both languages and themes; 44 px targets; Advanced disclosure for print-shop options.

### 5.24 QA

Eval project (F1); real-device checklist per phase tag (`docs/roadmap/device-checklist.md`: oldest
supported and current iPhone, iPad, Mac Safari, low-end Android Chrome, Windows Chrome); backup
export/restore e2e (H1); fuzz CSV, TSV paste, backup import and PDF open with random inputs.

### 5.25 SEC

H4 (CSP header, pdf.js eval off); PDF open bounded by render pixels, page count and time, and
cancellable; journal and logs keep ids, never file names (verify journal); no personal data in URLs.

---

## 6. Phases

Each phase ends deployed and tagged, with its device checklist passed. Owner time is listed because
corpus work blocks some items.

| Phase | Version | Contents | Owner time |
|---|---|---|---|
| H | 1.2.1 | H1–H8 | none |
| P0 Safety + measuring stick | 1.3 | F7 kv migrations + backup policy; DATA-2, DATA-3, DATA-4; PWA update handshake; diagnostic report; F4 byte budget; F3 scheduler + cancel; F1 runner + synthetic corpus + `/dev/label` (cards mode) + cards@1 baseline | label 20 scans (~2 h) |
| P1 Daily friction | 1.4 | OUT manual duplex + flip guide; OUT Ready sheet + per-OS print guides + iPadOS check; CAL-FIT; CAL-PAPER; EDIT quarter turns + swap/duplicate UI; SCAN quad editor; SCAN cards@2 (Stage A + B + scale state + decode once + Lanczos) | 40 more scans from ≥ 2 other devices (~3 h) |
| P2 Capture | 1.5 | DOCSCAN; IMP (HEIC probe, density, PDF page storage); QUAL quality@2; ENH enhance@2 + B&W preset; EDIT crop-to-card; PRN custom profile + manual-duplex flag | 30 phone photos labelled (~2 h) |
| P3 Measurement | 1.6 | CAL redesign (§5.12); VER redesign (§5.13); PRN printable area; FACE classical hints | print + ruler on 2 printers (~2 h) |
| P4 Output + polish | 1.7 | EXP measure + multi-part + lossless + format contract; COLOR strip; PRE rules; BATCH paste; DATA-1 encrypted backup + streaming restore; DOCS (if kept); LOCK; UX audit; SEC fuzz | device checks (~1 h) |

**Phase gates.** Entry: previous phase deployed and device checklist passed. Exit: every item `done`
per §10.5, metrics reported against the **previous engine's baseline on the holdout** (must not
regress; must improve where the item claims improvement). Absolute targets are set by the owner after
P0's baseline report and recorded in status.md with the reason.

---

## 7. Metrics protocol

- **Card detection:** a detection matches a labelled card one-to-one when IoU ≥ 0.9 (Hungarian
  assignment). Recall = matched / labelled cards. False pieces = unmatched detections per page,
  reported separately for card pages and for negative pages (blank, text, cluttered): target 0 on
  negatives. Duplicates count as false pieces.
- **Geometry:** per matched card, corner error in mm (scale state known only) and angle error; p50/p95
  with n.
- **DOCSCAN:** "accepted without edit" = all four auto corners within 1 % of the short side of the
  labels.
- **Quality:** agreement with labels on holdout; per-reason precision.
- **Calibration/verification:** offset error against ruler-measured truth; drift repeatability across
  sheets; reported as an uncertainty budget.
- **Performance:** on named devices (owner lists them, §9), cold and warm, p50/p95 over 5 runs, crash
  count.
- Every number carries n, the split it came from, and a 95 % interval.

---

## 8. Risks

| Risk | Mitigation |
|---|---|
| Owner corpus stays small or single-device | Labelled "experimental" until §4 minimums; synthetic corpus guards regressions only |
| iPhone memory | F4 byte budget, F3 cancel, tiles, measured exports, device checklist |
| Persisted shape changes | F7 migrations, refusal on newer data, round-trip tests, backup before migrating |
| Users print scaled | 100 mm check line on every sheet, CAL-FIT gate, per-OS guides |
| Scope creep | Cuts listed above; one item in progress; timebox + kill rule per risky item |
| Misuse for forgery | N8; no template generation, no identity-field editing, no PVC mode |
| Camera reload on iOS | Persist target before capture; "Choose photo" path |

---

## 9. Open questions for the owner

1. Which devices count as "oldest supported" (iPhone model, Android model)? They anchor every
   performance number.
2. Which printers do you and your users have, and which print one side only (manual duplex)?
3. ~~Documents mode is hidden from Home: return it, keep it reachable elsewhere, or retire it?~~
   Answered 2026-12-05: return it to Home (DOCS-2).
4. Can you borrow 2 other phones/scanners for the corpus (files stay on your Mac)?
5. Phase order after P1, if time is short.

---

## 10. Plan management

### 10.1 Identity and status

IDs: `H1`, `F3`, `SCAN-EDITOR`, `CAL-FIT`… One row per item in status.md:
`ID | Title | Phase | State | Commits | Baseline → result | Notes`.
States: `proposed → accepted → in-progress → done`, or `rejected` / `deferred` / `killed` (with
reason). One item `in-progress` at a time.

### 10.2 Review loop

Critique → triage in review-log.md (accept / partial / reject with evidence / verify) → plan version
bump with a "Changes" section → rejected findings stay logged. **A new red-team round is required
whenever a critical finding forces a design rewrite** (as T01 did), regardless of how many items
changed.

### 10.3 Change control

Scope change of an accepted item = review-log row + version bump. Persisted formats and dependencies
need an ADR before code.

### 10.4 Timebox and kill rule

Every risky item states a timebox (default 1 week of work) and a kill rule: if it does not beat the
previous baseline on the holdout by then, ship the simpler fallback named in its section and mark the
rest `killed` with the numbers. Named today: SCAN Stage B, DOCSCAN auto-quad, QUAL thresholds, FACE
detector, EXP streaming writer.

### 10.5 Definition of done (per item)

Code + unit tests + e2e where user-visible + eval not regressed + `npm run check` + `npm run e2e` +
ARCHITECTURE updated when structure changes + CHANGELOG when user-visible + deployed + status row with
baseline → result. Phase tags additionally need the device checklist.

---

## 11. Weak points the author still suspects

1. Paper-edge detection needs a dark or contrasting background; many flatbeds have a white lid. The
   wizard must explain "open the lid / put dark paper behind" clearly, and detection may still fail.
2. Ruler readings by non-technical users may be off by more than 0.5 mm; the UI needs a very clear
   "read here" drawing.
3. Manual-duplex flip instructions differ per printer model; a wrong guide wastes paper.
4. The owner corpus minimums (3 devices, 2 printers) may be hard to reach; P1 claims could stay
   "experimental" for a long time.
5. Terminating the worker on cancel loses its warm state (pdf.js, decoded page); repeated cancels may
   feel slow.
6. H3's "edited by hand" detection needs a reliable signal; today projects do not record whether their
   offsets came from the printer or the user.
