# Tibaeati Web — Execution Plan

Status: approved plan of record (2026-11-28). Every slice brief points here. Do not re-decide what §2 settles.
Inputs: `SPEC.md` (scope), `ARCHITECTURE.md` (layers), `DESIGN.md` (UI rules), `docs/parity/*.md` (behaviour, written from
the Swift app so nobody reads Swift again), `docs/adr/0001-stack.md` (stack).

---

## 0. Verified state at plan time

| Area | State |
|---|---|
| Deployed | https://hasanalaaa.github.io/tibaeati-web/ (S0 shell), CI deploys every push to `main` |
| Committed on `main` | S0 shell · S1 domain core (layout, duplex, validator, preflight, verification maths, solver maths, CSV) · S2 storage + library + backup · S4a PDF/PNG/calibration-sheet/photo/document writers. 182 tests green at that commit. |
| Uncommitted, from 3 interrupted agents | S5 printers + calibration screens (looks complete, unverified) · S4b `src/services/print` (done, tested) + `src/features/preview` hooks (no screen, no route) · S3 `src/features/editor/model` only (no UI) · 7 new `src/ui` components · prettier reformat of several `src/services/pdf|image` files (whitespace only, verified) |
| Health of working tree | `vitest`: 244 pass. `tsc`: FAILS (editor model: readonly arrays, 4 missing i18n keys). `eslint`: 23 errors. |
| Parity specs | `docs/parity/` complete for S3 S4 S6 S7 S8 S9 S10 + shared UI list + Apple-framework replacement table |

---

## 1. Definition of done (whole product)

1. Every SPEC Must (M1–M13, X1–X5) works offline in Safari iOS/iPadOS and macOS, installed to Home Screen / Dock.
2. `npm run check` and `npm run e2e` green on CI (Chromium + WebKit); `ship_check.py --with-tests` → SHIP (waivers only as in `.builder-kit.json`).
3. Zero network requests at runtime except same-origin static files (asserted by e2e).
4. Every Swift XCTest that is portable is ported under its Swift name; non-portable ones are listed in `docs/parity/README.md` with the reason.
5. Real-device checklist (§7) passed by the owner on iPhone + iPad + Mac.

---

## 2. Settled decisions (do not reopen)

| # | Decision | Reason |
|---|---|---|
| D1 | One writer per file set. Parallel builders only in separate git worktrees on `slice/<id>` branches, max 2 at once. | Interrupted parallel runs in one tree caused reformat collisions, scope bleed and a broken tree; 3 parallel agents hit the 5-hour limit. |
| D2 | Every slice is split into numbered steps; each step ends green (`npm run check`) and is committed on the slice branch. | A cut-off agent leaves a resumable, working branch instead of a broken tree. |
| D3 | R1 pre-creates every route, every i18n part file, every shared UI component and every dependency. Slices never edit `src/app/App.tsx`, `src/app/i18n/ar.ts`, `src/app/i18n/en.ts`, `src/ui/index.ts` or `package.json`. | Removes all shared-file conflicts. A slice that truly needs a new shared thing stops and reports. |
| D4 | i18n: each slice owns `src/app/i18n/parts/<slice>.ts` exporting `{ ar, en }`. Keys typed from the parts. Domain keys stay in `MessageKey`. | Typed keys + no conflicts. |
| D5 | Permanent e2e harness in `e2e/` (`@playwright/test`, Chromium + WebKit) with shared fixtures. No agent builds a scratch harness again. | Every agent rebuilt one; tokens wasted. |
| D6 | `npm run check` = `format:check` + lint + typecheck + test + build. Prettier runs only on files a step changed. | Formatting drift seen in S4a/S5. |
| D7 | New deps (exact-pinned, added in R1 only): `qrcode-generator` (QR, ECC M, byte mode UTF-8), `pdfjs-dist` (PDF page raster, lazy, worker served from own origin), dev: `@playwright/test`, `jsqr` (decode QR in tests). Nothing else without a plan change. | Covers every Apple-framework gap in `docs/parity/README.md`. |
| D8 | Batch overlay (text + QR) is drawn AFTER the back-flip transform, in reading orientation; only artwork is mirrored. | Swift mirrors the QR on flipped backs → unscannable. Bug fix, documented as WEB-DIFF. |
| D9 | QR parity is proven by decoding (`jsqr`) the generated module matrix and PDF raster, not by matching the CoreImage matrix hash. `testQRMatrixHashMatchesPreGeneratedReference` is marked not portable. | Encoders may choose a different mask; decoding is the real contract. |
| D10 | Frame detection and grading use our own JS box-filter downscale on decoded RGBA, Rec.601 luma, constants from `docs/parity/S9-scan-verify.md` §4. | Browser canvas scaling differs; own downscale keeps Swift test numbers. |
| D11 | Auto-calibration wizard gets an entry point (Calibration screen → "From a scan") and keeps existing X/Y offsets when it saves scale. | Swift wizard was unreachable and wiped offsets. Bug fix. |
| D12 | Face framing: `FaceDetector` when the browser has it, otherwise the Swift default framing (face target 0.42 of height) with manual adjust. No ML model in v1. | iOS Safari has no FaceDetector; a model adds MBs. SPEC "Later". |
| D13 | Scanner: camera `<input capture="environment">` + manual 4-corner perspective crop (own homography, worker). No auto edge detection in v1. | No VisionKit equivalent. |
| D14 | App lock: WebAuthn platform authenticator (Face ID / Touch ID), with a 6-digit PIN fallback (PBKDF2-SHA256, 210k iterations, salt in settings). Labelled "screen lock"; data is not encrypted, the UI says so. Privacy shield = cover on `visibilitychange` hidden. | Only local options; honest about scope. |
| D15 | Encrypted PDFs are rejected with a clear message (pdf-lib cannot write them). | Same outcome class as iOS locked PDFs. |
| D16 | Fixed Swift oddities: Arabic nudge arrows move the way the arrow points; verification uses the project's binding edge; "last calibrated" is recorded on every saved calibration; exposure tip fires only out of range; dashboard "updated" uses the newest of autosave/library. All others: keep Swift behaviour (incl. sharpness = variance, paper change does not re-run auto-tune). | Each listed in the spec's §7; decided once here. |
| D17 | Persisted schemas (IndexedDB v1, backup format v1) may still change without migration until S11 freezes them. After S11 every change needs a migration + test. | No user data exists yet. |
| D18 | English for `TODO-en` strings is written by the slice builder; Arabic for `TODO-ar` likewise; all listed in the slice report for the owner to skim. | No blocking on translation. |
| D19 | Printing = OS print dialog / share sheet + an "Actual size / 100 %, no fit-to-page, no borderless, duplex edge X" hint. No silent printing. | Platform limit (SPEC). |
| D20 | Print accuracy on paper is checked at the end (owner decision, 2026-11-14). | Owner request. |

---

## 3. Working method (token economy)

> **Owner override (2026-11-28):** no builder agents. The main thread implements every slice itself, committing straight to `main` after each green step; Haiku agents only for heavy reading/mapping. With one writer, D1/D3 relax: a shared component, route or i18n part is added in the first slice that needs it. The rest of §3 describes the superseded agent workflow.

**Roles.** Planner (main thread) briefs, verifies, merges, pushes, talks to the owner. Builder agents implement one slice each. No other agents except: `mapper` (Haiku) after R1 and S11 to build/refresh `.claude/codemap.md`; one `builder-kit:ui-reviewer` and one `ecc:security-reviewer` in S11.

**Model per slice.** Sonnet `builder` by default. `opus` for R0 (diagnosis), S9 (image algorithms), and S11 review fixes.

**Brief (the whole prompt a builder gets).**
```
Execute slice <ID> of /Users/hasanalaaa/tibaeati-web/PLAN.md (§5 <ID>), on branch slice/<id> [in worktree <path>].
Read first, in this order: PLAN.md §2–§4 and §5 <ID>, CLAUDE.md, ARCHITECTURE.md, DESIGN.md, the spec file named in the slice.
Read Swift only at a file:line the spec cites, only when the spec is unclear.
Commit after every step (message "<id>.<step>: <what>" + Co-Authored-By line). Do not push. Report in the §3 format.
```

**Builder rules (apply to every slice).**
- Own only the files listed in the slice. Never run `prettier --write .` or `eslint --fix` repo-wide.
- Before each commit: `npm run check` green. Before the final commit also `npm run e2e -- --grep @<id>` green.
- Tests come from the spec's "Tests to port" (Swift names as titles) + the slice's acceptance list. Never weaken an assertion.
- Screenshots: the slice's e2e saves `e2e/__screens__/<id>/<screen>-<phone|desktop>-<ar|en>-<light|dark>.png` (gitignored). The builder looks at the phone-ar-light and desktop-ar-dark ones and fixes visible defects before the final commit.
- If blocked by a missing shared thing (route, part, component, dependency): stop, report, do not add it.

**Report format (≤ 40 lines).** Status · commits (hash + title) · tests added (count, Swift names ported/skipped with reason) · acceptance results (last 3 lines of each command) · deviations (WEB-DIFF list) · strings the owner should skim · unverified items.

**Planner verification per slice (fixed, cheap).** `git log --oneline main..slice/<id>` · `git diff --stat` · run `npm run check` and `npm run e2e -- --grep @<id>` myself · view 2 screenshots · spot-read only files on the risk list of that slice · merge `--no-ff` to `main` · push (deploys) · one-line note to the owner.

**Resuming a cut-off builder.** If its cache is recent (< 1 h): SendMessage "continue from your last commit". Otherwise a new builder with the same brief + "steps 1..n are committed; start at step n+1". Never both.

---

## 4. Conventions frozen in R1

**Routes (hash).** `/` home · `/library` · `/settings` · `/printers` · `/printers/:printerId/calibration` · `/printers/:printerId/calibration/scan` (wizard) · `/mode/:mode` (new draft for a mode) · `/project/:id` (router by project mode → editor / photos / documents) · `/project/:id/preview` (cards) · `/project/:id/verify` (match verification) · `/project/:id/batch` (CSV) · `/onboarding` · `/lock`. Each route points at the feature's `index.ts` export; R1 ships placeholders where the feature is not built yet.

**Feature folders.** `editor` `preview` `printers` `calibration` `photos` `documents` `batch` `scan` (grading/enhance UI) `verify` `onboarding` `home` `library` `settings` `lock`. Features never import each other; cross-feature navigation is by route only; shared state goes through `src/services/storage`.

**i18n parts.** `src/app/i18n/parts/{shell,home,library,settings,editor,preview,printers,calibration,photos,documents,batch,scan,verify,onboarding,lock}.ts`.

**Shared UI kit (`src/ui`, all built in R1, each with a smoke test).** Existing 17 components plus: Pressable, EntranceStagger, ScreenHeader, SectionHeader, ProgressPill, InfoChip, HeroMetricCard, LoadingCard, ErrorAlert, InlineStatusCard, ImageFilePicker, FilePicker, CameraCapture (input only; perspective crop lives in `src/services/image/perspective.ts` + `src/features/scan`), ZoomPanStage (moved from preview), StepIndicator, RadioOptionRow, ToggleChip, Stepper, ConfidenceBar. Behaviour per `docs/parity/README.md` table. Rules: logical CSS only, 44 px targets, focus rings, `prefers-reduced-motion`, no text in components (labels via props).

**Image pipeline additions (R1, `src/services/image`).** `importImage(file)` (80 MiB, 24 MP cap, EXIF, returns blob fileName + pixel size + SHA-256 of decoded RGBA for duplicate detection) · `lumaGrid(blob, maxSide)` (own box-filter downscale, D10) · `perspective.ts` (homography solve + worker warp). Unit tests on the pure maths.

**e2e fixtures (`e2e/fixtures.ts`).** `seedProject(page, spec)` through the real storage API exposed on `window.__tibaeatiTest` only when `import.meta.env.MODE === 'test-e2e'` (a separate build mode used by `npm run e2e`; never in the production bundle — asserted by a test that greps `dist/`) · `syntheticImage(color, w, h)` · `readDownloadedPdf(download)` (pdf-lib page count/sizes) · `expectNoForeignRequests(page)` · `shot(page, id, name)` for the screenshot matrix.

---

## 5. Slices (order, owners, steps)

Order and parallelism: **R0 → R1 → (S3 ∥ S4) → S5v → (S6 ∥ S7) → (S8 ∥ S9) → S10 → S11.** `∥` = two worktrees at once.
After each merge `main` deploys; the owner can try the app from the first merge of S4.

### R0 — Recover the working tree (opus, main tree, branch `slice/r0`)
Goal: turn the interrupted work into green commits without losing any of it.
1. Commit `docs/parity/` and `PLAN.md` alone.
2. S5 printers + calibration: run the original S5 acceptance (printer state transitions, calibration save/clear round trip, sheet PDF = 2 A4 pages, persisted after reload). Fix gaps. Commit `r0.2`.
3. `src/services/print`: confirm its tests; commit `r0.3`.
4. Preview hooks and editor model: make them compile (fix readonly types; move the 4 `editor.warning.*` keys into `parts/editor.ts`), keep them unrouted; commit `r0.4`.
5. Fix all 23 lint errors in place (e.g. Popover static-element interaction → real button/dialog semantics). Commit `r0.5`.
6. Whitespace-only reformat of `src/services/pdf|image`: keep, commit `r0.6` separately so it never mixes with logic.
Acceptance: `npm run check` green; tree clean; tests ≥ 244. Planner merges + pushes.

### R1 — Foundations (sonnet, main tree, branch `slice/r1`)
Owns: `package.json`, `src/app/**`, `src/ui/**`, `src/services/image/{importImage,lumaGrid,perspective}*`, `e2e/**`, `playwright.config.ts`, `.github/workflows/deploy.yml`, `eslint.config.js`, `.prettierignore`, `ARCHITECTURE.md`, `DESIGN.md`.
1. Add `PLAN.md` and `docs/**` to `.prettierignore` (hand-formatted tables). Deps per D7, scripts: `format:check`, `e2e` (builds with `--mode test-e2e`, serves, runs Playwright), `e2e:install`. CI: add `format:check`, e2e on Chromium + WebKit, cache Playwright browsers.
2. Routes + placeholder screens for every route in §4; project router `/project/:id` reading the mode from storage.
3. All i18n part files (empty `{ ar:{}, en:{} }` where unused) wired once into `ar.ts`/`en.ts`; i18n tests cover parts.
4. Shared UI kit per §4 with smoke tests; ZoomPanStage moved from preview with its tests.
5. Image pipeline additions per §4 with unit tests (homography against known point sets; luma grid against hand-computed 4×4 cases).
6. e2e harness + fixtures + one `@r1` spec: install shell offline, every route renders, no foreign requests, test hook absent from production `dist/`.
7. Docs: ARCHITECTURE (routes, parts, kit, test hook), DESIGN (new components). Then planner runs `mapper` to create `.claude/codemap.md`.
Acceptance: `npm run check` + `npm run e2e` green on both browsers.

### S3 — Card editor (sonnet, worktree, `slice/s3`) · spec `docs/parity/S3-editor.md`
Owns: `src/features/editor/**`, `src/app/i18n/parts/editor.ts`, `e2e/s3.spec.ts`.
Steps: 1 finish model vs spec §3 (every action, derived values, autosave 500 ms `snapshot:false`, draft saved only once it has an image, bounded undo/redo 50) with unit tests · 2 editor screen layout per spec §1.4–1.9 (phone single column + bottom sheet; tablet/desktop grid + side panel) · 3 import: picker, camera, drag-drop, paste, bulk fill order + SHA-256 dedupe (spec §2 F2, §4.2) · 4 ImageAdjustEditor screen per §1.10/§3.6 (pointer pan/pinch, wheel, nudge, 90° rotate, grid/axes, fit/fill/reset, own undo) · 5 paper/margins/kind sheets, printer profile apply via `printerStore` · 6 keyboard shortcuts + help popover · 7 e2e `@s3` (create from mode, no library entry before first image, import 2 images, adjust, undo/redo, reload persists, library lists it) + screenshot matrix.
Risk list for planner spot-read: placement maths reuse (`cardImageDrawRect`), autosave flush on route leave.

### S4 — Preview & export (sonnet, worktree, `slice/s4`) · spec `docs/parity/S4-preview.md`
Owns: `src/features/preview/**`, `src/services/image/paintOps*`, `src/app/i18n/parts/preview.ts`, `e2e/s4.spec.ts`.
Steps: 1 reconcile existing hooks with spec TS-CHECK/GAP items · 2 page grid + lazy sequential canvas render within budget · 3 summary + preflight panel (blocking first) + action bar (PDF, PNG, Print, Share; blocked export shows reason) · 4 page inspector · 5 duplex overlay (opacity + difference, registration values) · 6 print hint (D19), journal record · 7 e2e `@s4` (3 complete cards → 2 pages, PDF = 2 A4, one-sided warns but allows, unreadable image blocks) + screenshots.
After S3+S4 merge: **owner checkpoint A** (§7 items 1–4).

### S5v — Printers & calibration polish (sonnet, main tree, `slice/s5v`)
Owns: `src/features/printers/**`, `src/features/calibration/**`, their parts, `e2e/s5.spec.ts`.
Steps: 1 replace local `saveBlob.ts` with `src/services/print` (remove TODO) · 2 record calibration in journal on every save (D16) · 3 e2e `@s5` (two printers, activate, sheet PDF, offsets persist, clear) + screenshots.

### S6 — Personal photos (sonnet, worktree, `slice/s6`) · spec `docs/parity/S6-photos.md`
Owns: `src/features/photos/**`, parts/photos, `e2e/s6.spec.ts`.
Steps: 1 state + import (flatten to white, D12 framing) · 2 CropCanvas screen (3:4, guides, clamped placement, low-DPI warning) · 3 sheet preview + export/print/share via existing `exportPersonalPhotosPdf` · 4 autosave/save-now per spec · 5 tests from spec §6 + e2e `@s6` (import, crop, PDF = 1 A4 with 10 draws).

### S7 — Documents & passport (sonnet, worktree, `slice/s7`) · spec `docs/parity/S7-documents.md`
Owns: `src/features/documents/**`, `src/services/pdf/import*` (new: validate with pdf-lib, raster with lazy pdfjs), parts/documents, `e2e/s7.spec.ts`.
Steps: 1 job state + templates (passport data page / open spread both ways, licence, A4, A5, custom) · 2 import images + PDFs (D15, size limits), page list (rotate, reorder, crop, delete) · 3 scanner flow (CameraCapture + perspective crop, D13) · 4 settings (copies stepper, paper, margins, gaps, border) + single-page preview (pdfjs for PDF pages) · 5 export/print via `exportDocumentPdf` (vector pass-through) · 6 tests from spec §6 + e2e `@s7` (mixed image+PDF job, original sizes preserved, copies).

### S8 — Batch CSV (sonnet, worktree, `slice/s8`) · spec `docs/parity/S8-batch.md`
Owns: `src/features/batch/**`, `src/services/pdf/batchOverlay*`, `src/services/image/qr*`, parts/batch, `e2e/s8.spec.ts`.
Steps: 1 import sheet (CSV only, limits, Excel guidance error, field mapping, template validation with domain `fields.ts`) · 2 project construction (200-row cap, plan-key codec per spec) · 3 QR module matrix (`qrcode-generator`, ECC M, UTF-8) + vector drawing with 4-module quiet zone · 4 text overlay raster (multi-line wrap, Arabic shaping via canvas) inside safe area · 5 overlay draw after flip (D8) in PDF + preview paint · 6 tests from spec §6 (QR decodes Arabic payload via jsqr, quiet zone, safe area within card, 200/201 rows, 50-row fixture page count) + e2e `@s8`.

### S9 — Scan quality, verification, auto-calibration (opus, worktree, `slice/s9`) · spec `docs/parity/S9-scan-verify.md`
Owns: `src/features/scan/**`, `src/features/verify/**`, `src/features/calibration/scan*` (wizard files only), `src/domain/scan/**` (grading maths), `src/domain/calibration/detect*` (frame detection on luma grid), parts/scan + parts/verify, `e2e/s9.spec.ts`.
Steps: 1 grading maths on luma grid (D10) + Swift tests · 2 enhancement filter in worker (saturation 1.06, contrast 1.14, unsharp 0.32 σ2) + loose-threshold tests · 3 enhancement sheet UI hooked into editor via route `/project/:id` query flag (no feature import) · 4 frame detection + synthetic-sheet tests (blank → frameNotFound, drift recovered, geometry within 1 %) · 5 verification service + screen (scan front/back, measure, propose, safety gates, apply via printerStore; D16 binding edge) + ported view-model tests · 6 wizard (D11) + tests · 7 e2e `@s9` with synthetic rendered sheets.

### S10 — Shell: onboarding, dashboard, settings, lock (sonnet, main tree, `slice/s10`) · spec `docs/parity/S10-shell.md`
Owns: `src/features/{onboarding,home,settings,lock}/**`, parts/{shell,home,settings,onboarding,lock}, `src/services/storage/lock*`, `e2e/s10.spec.ts`.
Steps: 1 onboarding flow + gate (`onboardingCompleted` once) + tests · 2 home dashboard (resume last project, last calibrated, mode cards with Pressable/EntranceStagger) · 3 settings parity (language, appearance, margins, printers link, storage, backup, about, privacy) · 4 lock (D14: WebAuthn create/verify locally, PIN fallback, re-lock on return after N min as Swift) + privacy shield · 5 error surfacing per spec §1.7 · 6 e2e `@s10`.

### S11 — Hardening & launch (opus, main tree, `slice/s11`)
1 port the ~30 remaining storage/printer/project XCTests listed in `docs/parity/README.md` · 2 `ecc:security-reviewer` pass (CSP, zip import, file limits, test hook absent, no network) → fixes · 3 `builder-kit:ui-reviewer` pass on the screenshot matrix (RTL, contrast, a11y) → fixes · 4 performance: bundle budget (shell < 1.5 MB gz, pdfjs lazy), 8-card 600 dpi export on WebKit within memory · 5 freeze schemas (D17): write `docs/contracts.md`, add migration test scaffold · 6 README (Arabic first) + install guide with screenshots, CHANGELOG, version 1.0.0 · 7 `ship_check.py --with-tests` → SHIP · 8 mapper refresh.
Then **owner checkpoint B** (§7 all items).

---

## 6. Risk register (owner of each = the slice)

| Risk | Slice | Mitigation |
|---|---|---|
| iOS Safari canvas/memory limits on large exports | S4, S7, S11 | 12 MP canvas budget already enforced; sequential renders; WebKit e2e at 600 dpi |
| IndexedDB eviction on iOS | S10 | `navigator.storage.persist()` prompt, backup reminder after N projects (S10 settings) |
| pdfjs worker vs CSP | R1, S7 | worker file from own origin, `worker-src 'self'`; e2e asserts no CSP violations |
| HEIC photos on non-Apple browsers | S3 | decode failure → typed error "convert to JPEG"; Safari decodes natively |
| Arabic text in PDFs | S8 | canvas raster at 600 dpi (existing `textToPng`); visual check in screenshots |
| QR scannability | S8 | D8 + D9 decode tests |
| Frame detection drift between browsers | S9 | D10 own downscale; synthetic tests on both engines |
| Agent cut-off mid-slice | all | D2 step commits; §3 resume rule |
| Shared-file conflicts | all | D3 |
| WebAuthn on installed iOS PWA | S10 | PIN fallback; e2e uses virtual authenticator (Chromium) |

---

## 7. Owner checklist (real devices; the only manual testing)

1. iPhone Safari: open the site, Share → Add to Home Screen, open from the icon, enable Airplane mode, the app still opens.
2. Create a Unified card project with 2 photos, reload, it is still there.
3. Export PDF, open it in Files, page size shows A4.
4. Print through AirPrint at 100 %; measure one card with a ruler (85.6 × 54.0 mm). (D20: tolerance tuning comes after.)
5. Same on iPad; on Mac Safari: File → Add to Dock.
6. Backup → restore on another device (AirDrop the file).
7. Personal photos sheet, passport page, batch CSV of 5 rows (QR scans with the iPhone camera), a calibration sheet printed duplex.
8. Lock with Face ID, background the app, return, it asks again.
