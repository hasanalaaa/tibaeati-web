# S4 — Final preview, page inspector, duplex overlay, printing/export plumbing

Swift sources: `Views/Preview/PreviewScreen.swift` (PS), `Views/Preview/PagePreviewInspector.swift` (PPI),
`Views/Preview/DuplexOverlayInspector.swift` (DOI), `ViewModels/PreviewViewModel.swift` (PVM),
`Services/AirPrintService.swift` (APS), `Services/TemporaryExportStore.swift` (TES).

A web version already exists in `src/features/preview/*` (usePreview, pageSequence, renderPage, zoomPan, measure,
FullScreenDialog, ZoomStage) with its own strings in `src/app/i18n/parts/preview.ts` (S4b). It intentionally differs in
places (summary card, export status, measurement overlay). This file states the Swift behaviour; gaps are marked
**GAP** (Swift has it, web does not yet) or **WEB-DIFF** (web deliberately differs; keep).
Rendering/export functions are ported: `src/services/image` (render, exportPages), `src/services/pdf/export.ts`
(`exportProjectPdf`), `src/services/print` (save/share/print).

---

## 1. Screens and navigation

### 1.1 PreviewScreen (PS:61-141)
Reached from the editor Generate button with an unsaved, normalized snapshot (S3 F8). Inline nav bar. Scroll content,
padding 20. Top to bottom:
1. Header: `preview.title` / `preview.subtitleSwift` (Swift text says "…الحفظ أو المشاركة"; web key text says "…الطباعة";
   WEB-DIFF, keep web).
2. Summary card (`PremiumHeroMetricCard`): title `preview.title`, message `preview.summaryMessage`; pill `preview.pagesCount` =
   rendered front+back image count; chip `"{preview.readyToExport}: {pending|done}"` where pending while rendering.
   WEB-DIFF: web shows paper/cards/sheets/duplex/dpi summary instead.
3. Checklist card: header `preview.checklist.title`, one checkmark row per `checklist` item (§3.2). **GAP**: web shows the
   preflight report instead of this list; port the list items into the summary or keep both.
4. Duplex verification card — only when not rendering AND at least one front/back pair exists:
   header `preview.duplex.title`, body `preview.duplex.body`, one row per pair (scope icon + pair title) → push DOI;
   then accent capsule link `preview.verifyMatch` → push MatchVerificationView(profile: active printer profile) (S9),
   a11y hint `preview.verifyMatch.hint`. **GAP**: the "Verify match" entry point.
5. Warnings card — only when `warnings` non-empty: header `preview.warnings.title`, one row per string (§3.3). **GAP**.
6. Pages: while `isRenderingPreview` → loading card (`preview.loading`, `preview.loadingBody`). Else a list of page cards in
   order front₀, back₀, front₁, back₁, …; each: title (§3.4), label `preview.page.open` ("اضغط للتكبير"), image fit-to-width,
   corner 22. Tap → push PPI with that page. A11y label `"{title}. {preview.page.open}"`.
7. Spacer 120.

Bottom bar (safe-area inset, fades in after 0.18 s):
- Row 1: filled `export.pdf` ("حفظ PDF", doc icon) → `exportPDF()`; on success open share sheet with exported URLs.
  Disabled while rendering or exporting.
- Row 2: `preview.printDirect` → export PDF URL then AirPrint to saved printer (§4.1); errors → alert.
  Disabled while rendering/exporting. `preview.choosePrinter` → system printer picker; success saves printer and alert
  `preview.printerSaved{name}`; cancel → nothing. Disabled while exporting only.
- Row 3: `export.png` ("حفظ كصور") → `exportImages()`; success → share sheet. `export.share` → share sheet with the last
  exported URLs; disabled (and 50 % opacity) when no exported URLs, rendering, or exporting.
All action labels show disabled styling while rendering or exporting.
WEB-DIFF: the browser cannot pick/save a network printer or print silently; web has Save PDF / Save PNG / Print (browser
print dialog) / Share. Drop "Direct print" and "Choose printer" (see §4.1).

Alert: title `common.error`, OK `common.ok`, message = `errorMessage ?? printerMessage`; dismissing clears both.

Lifecycle: on appear → `startLoadingIfNeeded()` (renders once per screen instance); entrance animation re-runs when rendering
finishes.

### 1.2 PagePreviewInspector (PPI)
Pushed with zoom transition. Principal toolbar title = page title (15 pt bold). Full-screen zoom/pan canvas:
- Shows the preview image immediately; in the background calls `loadDetailedImage()` (= `renderInspection(pageID)` at
  **200 DPI**) and swaps it in when ready (errors ignored, keeps the preview).
- Pinch zoom 1…6 with rubber band (0.55) beyond bounds while pinching; on end clamp and, if ≤1, reset offset.
- Drag only when scale > 1; offset bounded so the image edge never leaves the container edge:
  `maxOffset = max(0, (fitted*scale - container)/2)` per axis, `fitted` = aspect-fit size of the image in the container.
- Double tap: light haptic 0.6; if scale > 1 → scale 1, offset 0; else scale **2.6**. Spring(0.35, 0.86).
- Hint chip `preview.inspector.hint` at bottom only when scale ≤ 1.
TS: `src/features/preview/zoomPan.ts` (MIN 1, MAX 6, DOUBLE_TAP 2.6) — ported. WEB-DIFF: web adds buttons, overlays and
measurements.

### 1.3 DuplexOverlayInspector (DOI)
Pushed; nav title = pair title. Canvas: front image (unless "back only"), back image mirrored by binding edge
(`longEdge` → scaleX −1; `shortEdge` → scaleY −1), drawn with opacity `backOpacity` (or 1 in back-only), blend `difference`
when difference mode and not back-only. Both images aspect-fit with 16 px padding. Pinch 1…6 (no rubber band), drag only when
scale >1 (unbounded), double tap toggles 1 ↔ **2.5**; reduce motion disables animation.
Bottom controls:
1. Status row: icon checkmark.seal (if `registrationReport.isDigitallyExact`) else warning triangle; text
   `registrationStatus(report)`.
2. Opacity slider 0…1 (default 0.5) with `"{round(v*100)}%"` — hidden in back-only mode.
3. Two toggle buttons: `duplexOverlay.difference` (turning on/off also forces back-only OFF);
   `duplexOverlay.backOnly` (turning ON forces difference OFF).
4. Explanation `duplexOverlay.explain`.
Existing TS keys: `duplexOverlay.*`.

### 1.4 Share sheet
`ActivityViewController(exportedURLs)` — web: `shareExportFiles` / `saveFiles` in `src/services/print/actions.ts`.

---

## 2. User flows

### F1 Open preview
1. VM init: normalize project; build layout; run preflight (§3.1). 2. Screen appears → render previews sequentially:
   all front pages then all back pages, each off-main-thread at `recommendedPreviewDPI(pageSize, screenScale, clampedExportDPI,
   totalPageCount)` with preview overlays (safe area if enabled). 3. Any render error → `errorMessage`, rendering stops,
   pages rendered so far stay. Cancellation (screen gone) → silent.

### F2 Save PDF
1. Guard not already exporting (second tap ignored, returns false). 2. `isExporting = true`, clear `exportedURLs`.
3. Off-main: `PDFExportService.exportPDF(project)` → one URL. 4. Success with ≥1 URL → share sheet. Error → `errorMessage`.

### F3 Save as images
Same as F2 with `ImageExportService.exportImages(project)` (one PNG per page). PNG DPI may be reduced for memory (warning in
§3.3).

### F4 Share again
Share button opens the share sheet with the last export's URLs (enabled only if any).

### F5 Direct print (iOS only)
1. Export PDF URL (not stored in `exportedURLs`). 2. `printPDF(url, jobName: name.nonEmpty ?? "Tibaeati", to: saved printer,
   bindingEdge)` (§4.1). Errors: no saved printer → `airprint.notSaved`; bad URL or printer unreachable →
   `airprint.unavailable`; job prep → `airprint.prepareFailed`; system errors → their text. All go to `printerMessage`.

### F6 Choose printer (iOS only)
System picker; cancel → nil (no message); success → `SettingsViewModel.saveAirPrintPrinter` and `preview.printerSaved`.

### F7 Inspect page / duplex pair — see 1.2 / 1.3.

### F8 Verify match → S9.

---

## 3. State and actions (PreviewViewModel)

### 3.1 Properties
| Property | Rule |
|---|---|
| `project` | `ProjectValidator.normalized(input)` (immutable for the screen). |
| `layout` | `buildLayout(project)` (`src/domain/layout/engine.ts`). |
| `preflightReport` | `inspectPreflight(project, facts)`. |
| `frontPreviewImages`, `backPreviewImages` | Appended as rendered; cleared at `loadPreviews` start. |
| `exportedURLs` | Result of last successful export (cleared at export start). |
| `errorMessage?` | |
| `isRenderingPreview` | true from `loadPreviews` start until finished or error (not reset on cancel). |
| `isExporting` | true during `runExport`. |
| `didStartLoading` | `startLoadingIfNeeded` runs `loadPreviews` only once. |
| `effectiveRasterDPI` | `effectiveExportDPI(layout.pageSize, clampedExportDPI)` (`src/services/image/placement.ts`). |

### 3.2 `checklist` (PVM:47-71), in order
1. `preview.check.pages{count = layout.totalPageCount}`
2. `preview.check.dpi{dpi = Int(round(effectiveRasterDPI))}`
3. `preview.check.paper{paper display name}`
4. `preview.check.safeArea{%.1f safeAreaMM}`
5. `preview.check.duplex{duplexEdge title}`
6. `registrationStatus(layout.registrationReport)`
7. `preview.check.gap{%.3f effectiveHorizontalGapMM, %.3f effectiveVerticalGapMM}`
8. mixed only: `preview.check.mixed{unified = cards of unified with any image, housing = same for housing}`
9. if `showCropMarks` → `preview.check.cropMarks`
10. if `showRegistrationMarks` → `preview.check.registrationMarks`

### 3.3 `warnings` (PVM:73-92), in order, de-duplicated by exact string
1. cards with any image where exactly one side set > 0 → `preview.warn.oneSided{n}`
2. no card has any image → `preview.warn.noImages`
3. `|backOffsetXMM| > 0.1 || |backOffsetYMM| > 0.1` → `preview.warn.calibrationApplied`
4. `effectiveRasterDPI + 1 < clampedExportDPI` → `preview.warn.pngReduced{dpi = Int(round(effectiveRasterDPI))}`
5. low resolution (first match wins): for each card with any image (array order): front needs more → `preview.warn.lowFront`;
   else back needs more → `preview.warn.lowBack`. "Needs more": pixel size known; `bleed = bleedMM*2`;
   `reqW = mmToPixels(kindW + bleed, effectiveRasterDPI) * normalized(placement).scale`, same for H;
   needs more iff `pxW + 8 < reqW || pxH + 8 < reqH`. Unknown pixel size → false.
6. for each preflight issue with severity ≠ information: `"{title}: {detail}"` unless already present.

### 3.4 Titles
- Page title (PS:161-172): `kind` = first slot kind of `layout.frontPages[sheetIndex]`; side = fronts/backs.
  Mixed with kind → `preview.pageTitle.kind{number, kind, side}`; else `preview.pageTitle{number, side}`.
  `number` is the 1-based position in the interleaved list (front of sheet i = 2i+1, back = 2i+2).
  WEB-DIFF: web uses "ورقة {sheet} · …" (sheet-based) — keep web.
- Duplex pair title: mixed with kind → `preview.duplex.pairKind{kind, n = count of front pages with same kind up to and
  including i}`; else `preview.duplex.pair{sheet = i+1}` (existing keys; same wording).
- Pairs: `count = min(front images, back images)`.

### 3.5 Actions
| Action | Rule | Calls |
|---|---|---|
| `startLoadingIfNeeded()` | once per VM. | |
| `loadPreviews()` | cancel previous task; sequential render (F1). | `createPageRenderer` (`src/features/preview/renderPage.ts`) |
| `renderInspection(pageID)` | `index = pageID / 2`; even id → front pages, odd → back; out of range → `noPrintableCards`; render at **200 DPI** with overlays. | |
| `exportPDF()` / `exportImages()` | `runExport` (F2/F3). | `exportProjectPdf`, `exportPagesPng` |
| `exportPDFURL()` | export without touching `exportedURLs`/`isExporting`. | |
| `clearExports()` | `exportedURLs = []` (unused by UI). | |

---

## 4. Algorithms not yet ported / Apple-only behaviour

### 4.1 AirPrint (APS) — Apple-only (UIKit printing)
What it does:
- `configuredController`: job name = `normalizedProjectName(jobName)`; output type general; orientation portrait;
  duplex = none if `singleSided`, else long-edge or short-edge from the project; renderer = `ExactSizePDFPageRenderer`
  (draws each PDF page at 1:1 points anchored at the sheet top-left, never scaled to the printable area); paper chooser picks
  `UIPrintPaper.bestPaper(forPageSize: first page media box)`; shows paper selection and copies.
- `presentSystemPrintSheet` (used by S6/S7 with `singleSided: true`; iPad presents from the top view bounds).
- `printPDF` to a saved printer: contacts printer first (unreachable → `printerUnavailable`), prints without UI.
- `choosePrinter`: system picker → `SavedAirPrintPrinter(urlString, displayName, note: nil)`.
Browser replacement: `printPdf(file)` in `src/services/print/actions.ts` (hidden iframe + `print()`, or share/open
fallback). Duplex, paper and 100 % scale cannot be forced; show `export.hint.*` (existing) before printing. No saved-printer
or silent printing: drop F5/F6 and the AirPrint section of Settings (S10).

### 4.2 TemporaryExportStore (TES) — file-system only
Rules: only `pdf|png`; directory `tmp/TibaeatiExports`; file name `"{safe(baseName)}{-safe(descriptor)}-{UUID}.{ext}"`;
writes atomically with file protection, excluded from backup; refuses any URL outside that directory (`invalidFileName`)
BEFORE writing; prunes regular pdf/png files older than **24 h** (`exportRetentionInterval`) on every `makeURL`.
Browser replacement: exports are in-memory Blobs handed to download/share; name with `pdfFileName`/`pageImageFileName`
(`src/services/print/fileNames.ts`); revoke object URLs after use. Retention/pruning and foreign-destination checks are
not applicable.

---

## 5. Strings
Existing keys to reuse: `preview.title`, `preview.loading`, `preview.loadingBody`, `preview.page.open`,
`preview.duplex.title`, `preview.duplex.body`, `preview.duplex.pair`, `preview.duplex.pairKind`, `export.pdf`,
`export.png`, `export.share`, `duplexOverlay.difference`, `duplexOverlay.backOnly`, `duplexOverlay.explain`, `inspector.hint`
(web wording), `common.error`, `common.ok`.

| key | ar | en |
|---|---|---|
| preview.subtitleSwift | راجع الصفحات النهائية قبل الحفظ أو المشاركة | Review the final pages before saving or sharing |
| preview.summaryMessage | الصفحات النهائية جاهزة للمراجعة والحفظ أو المشاركة بتخطيط واضح ومصقول. | Your final pages are ready to review, save, or share with a polished layout. |
| preview.pagesCount | الصفحات | Pages |
| preview.readyToExport | جاهز للتصدير | Ready to export |
| preview.pending | قيد المعالجة | Pending |
| preview.done | مكتمل | Done |
| preview.checklist.title | فحص نهائي قبل التصدير | Final export checklist |
| preview.warnings.title | تنبيهات ذكية | Smart warnings |
| preview.pageTitle | الصفحة {number} - {side} | Page {number} - {side} |
| preview.pageTitle.kind | الصفحة {number} - {kind} - {side} | Page {number} - {kind} - {side} |
| preview.side.fronts | الأوجه | Fronts |
| preview.side.backs | الأظهر | Backs |
| preview.verifyMatch | تحقق من المطابقة | Verify match |
| preview.verifyMatch.hint | يمسح وجهي ورقة الاختبار ويقيس الانحراف الحقيقي ثم يقترح التصحيح | Scans both sides of the test sheet, measures real drift, proposes the correction |
| preview.printDirect | طباعة مباشرة | Direct Print |
| preview.choosePrinter | اختيار طابعة | Choose Printer |
| preview.printerSaved | تم حفظ {name} | Saved {name} |
| preview.inspector.hint | بإصبعين للتكبير · نقرتان للتبديل | Pinch to zoom · double-tap to toggle |
| preview.check.pages | عدد الصفحات: {count} | Pages: {count} |
| preview.check.dpi | دقة الصور الفعلية: {dpi} DPI | Effective image resolution: {dpi} DPI |
| preview.check.paper | مقاس الورق: {paper} | Paper: {paper} |
| preview.check.safeArea | المساحة الآمنة: {mm} مم | Safe area: {mm} mm |
| preview.check.duplex | ربط الدوبلكس: {edge} | Duplex binding: {edge} |
| preview.check.gap | الفجوة الفعلية: {h} × {v} مم | Effective gap: {h} × {v} mm |
| preview.check.mixed | كلاهما: {unified} موحدة ثم {housing} سكن في المكان التالي مباشرة، وكل وجه يتبعه ظهره في PDF | Both: {unified} Unified then {housing} Housing; every front is followed by its back in the PDF |
| preview.check.cropMarks | علامات القص مفعلة | Crop marks are enabled |
| preview.check.registrationMarks | علامات التسجيل مفعلة | Registration marks are enabled |
| preview.warn.oneSided | يوجد {count} بطاقة بوجه واحد فقط | {count} cards have only one side |
| preview.warn.noImages | لا توجد بطاقات تحتوي صوراً | No cards contain images |
| preview.warn.calibrationApplied | تم تطبيق معايرة على ظهر الصفحة | Back-side calibration is applied |
| preview.warn.pngReduced | تم خفض دقة PNG تلقائياً إلى {dpi} DPI لحماية الذاكرة؛ تصدير PDF غير متأثر. | PNG resolution is limited to {dpi} DPI for memory safety; PDF export is unaffected. |
| preview.warn.lowFront | إحدى الصور الأمامية أقل من الدقة المطلوبة | A front image is below the requested output resolution |
| preview.warn.lowBack | إحدى الصور الخلفية أقل من الدقة المطلوبة | A back image is below the requested output resolution |
| airprint.missingPresenter | تعذر فتح واجهة الطباعة. | The print interface could not be presented. |
| airprint.notSaved | لم يتم حفظ طابعة AirPrint بعد. | No AirPrint printer has been saved yet. |
| airprint.unavailable | الطابعة المحفوظة غير متاحة على الشبكة حالياً. | The saved printer is currently unavailable. |
| airprint.prepareFailed | تعذر تجهيز مهمة الطباعة. | The print job could not be prepared. |

The `airprint.*` and `preview.printDirect/choosePrinter/printerSaved` keys are only needed if a native wrapper is ever added;
omit them from the PWA bundle.

---

## 6. Tests to port
| Swift test | File | Asserts |
|---|---|---|
| testLargePreviewCollectionStaysWithinAggregatePixelBudget | DocumentStudioTests | A4 points, screenScale 3, preferred 600, pageCount 200 → `recommendedPreviewDPI`; `w*h*(dpi/72)^2*200 ≤ 24,000,001`. Function is ported (`placement.ts`); only the test is missing. |
| testExportWriterRejectsForeignDestinationBeforeWriting | DocumentStudioTests | TES refuses a URL outside its directory and leaves the file unchanged. Not applicable in the browser (no file system) — do not port; note in the test plan. |

No other preview/AirPrint XCTests exist.

---

## 7. Open questions
1. Should the web keep the Swift checklist and "smart warnings" lists (GAP) or rely only on the preflight report it shows now?
   Several warnings (PNG DPI reduced, low resolution, calibration applied) are not preflight issues.
2. Swift renders the preview from an unsaved snapshot; web loads by id. Confirm the editor flushes the save before
   navigation (S3 §1.4).
3. `isRenderingPreview` is not reset when the render task is cancelled; harmless in Swift (screen gone). No action.
4. Low-resolution rule checks only the first offending card and reports front before back; keep as single message?
