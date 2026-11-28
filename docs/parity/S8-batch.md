# S8 — CSV batch generation, variable-data overlay (text + QR)

Swift sources: `Views/Batch/BatchImportView.swift` (BIV, includes `BatchImportModel`), `Services/BatchGenerationService.swift`
(BGS), `Services/BatchRenderer.swift` (BR), `Models/BatchField.swift`, overlay call site `Services/PDFExportService.swift:80-97`.

Ported already: CSV parser `src/domain/batch/csvParser.ts` (`parse`, `parseData`, `MAXIMUM_INPUT_BYTES = 2 MiB`,
`BatchCSVError`), field templates `src/domain/batch/fields.ts` (`validate`, `isQRTemplate`, `qrPayload`, `renderText`,
`BatchFieldError`), card fields `batchFrontPlanKey`/`batchBackPlanKey` (`src/domain/models/cardEntry.ts`), `reidentifiedCard`.
NOT ported: the import sheet, `makeProject`, the plan-key codec, QR generation, overlay drawing
(`src/services/pdf/pagePlan.ts:70` says overlays are not drawn yet).

---

## 1. Screens and navigation

### 1.1 Entry
Card editor → kind section bulk controls → "Import from CSV" (`editor.bulk.csv`) → sheet `BatchImportView(kind)` with the
app locale and layout direction (S3 §1.7). On successful generate: callback `onGenerate(project)` → editor
`loadBatchProject(project)` → sheet dismissed.

### 1.2 BatchImportView (BIV:33-74)
Own nav stack, inline title `batch.title`, cancellation toolbar button `common.cancel` (dismiss, nothing kept).
Scroll content (max content width, padding 20). Top to bottom:
1. File card (step 1): header `batch.step1` (tablecells icon); footnote `batch.step1.body`; filled button = picked file
   name, or `batch.chooseFile` when none (doc.badge.plus); after a successful read: success footnote
   `batch.readOk{rows, columns}`.
2. Mapping card (step 2, elevated) — only when a table is loaded:
   - header `batch.step2` (link icon);
   - caption `batch.columns` + chips of column names (adaptive grid min 88 px, LTR, monospaced, one line, tooltip = name);
   - text field `batch.frontText` (placeholder `batch.frontText.placeholder`) ↔ `frontTemplate`;
   - text field `batch.backText` (placeholder `batch.backText.placeholder`) ↔ `backTemplate`;
   - text field `batch.qr` (placeholder `{qr:{name}|{id}}`) ↔ `qrTemplate`;
   - caption `batch.syntax`;
   - two template face pickers side by side: front (tile 62×86, creditcard icon or the picked image, label
     `batch.frontArt`, a11y `batch.frontArt.a11y`), back (rectangle.portrait icon, `batch.backArt`, `batch.backArt.a11y`);
   - `validationMessage` caption in warning colour when set;
   - filled button `batch.generate{count = rows}` (square.stack.3d.up.fill), disabled + 55 % opacity when `!canGenerate`,
     a11y hint `batch.generate.hint`.
3. Failure card — when `failureMessage` set: warning text + triangle icon, warning-tinted background.
File importer: content types CSV and plain text. Alert (title `batch.importFailed`, OK `common.ok`) for `fatalError`.

### 1.3 States
- Initial: only the file card.
- Read error: failure card; no mapping card (table cleared).
- Loaded: mapping card; generate disabled until a front artwork is picked.
- Validation error after Generate: caption; cleared by editing any of the three template fields or picking art.

---

## 2. User flows

### F1 Pick and read CSV (`loadCSV`, BIV:318-354)
1. Reset `table`, `fileName`, `failureMessage`, `validationMessage`.
2. Extension check (case-insensitive): must end `.csv` or `.txt` else `notCSV(fileName)` → `batch.err.notCsv{name}`.
3. File size > 2 MiB (2 × 1024 × 1024) → `inputTooLarge` → `batch.err.tooLarge` (checked before reading).
4. Read and parse (`parseData`). CSV errors → messages §5 (`batch.err.*`).
5. Row capacity: rows > 200 → `tooManyRows(count, 200)` → `batch.err.tooManyRows{count, max}`; rows == 0 → `emptyFile`.
6. Success → `table`, `fileName = last path component`.
7. Any other error (file unreadable, picker failure) → `fatalError` alert with its text.
Web: `<input type="file" accept=".csv,.txt,text/csv,text/plain">`; use `file.name`, `file.size`, `file.arrayBuffer()`.

### F2 Pick template artwork (`loadTemplate`)
Single image picker per face. Decode with the S3 importer; failure → `validationMessage = batch.err.templateImage`; success
→ store the image and clear `validationMessage`. Back art optional.

### F3 Generate (`generateProject`, BIV:373-412)
1. No table → nothing. Clear `validationMessage`.
2. No front art → `batch.err.needFrontArt`, stop.
3. Configuration: each template = nil if the field is empty (NOT trimmed — a single space is a template).
4. `makeProject(name: fileName without extension ?? batch.defaultName, kind, mode: kind == unified ? unifiedOnly :
   housingOnly, front art, back art, table, configuration)` (§3.2).
5. Errors: `BatchFieldError` → `batch.err.unknownColumn{column}` / `batch.err.invalidTemplate{reason}`;
   `tooManyRows` → `batch.err.tooManyRowsShort{count,max}`; `notCSV` → `batch.err.notCsvShort{name}`; other →
   its text. All into `validationMessage`.
6. Success: success haptic; `onGenerate(project)`; dismiss.
Effect in the editor: mode becomes the single kind's mode even if the editor was `mixed`; settings stay the editor's.

### F4 Export / preview of a batch project
Regular editor → preview → PDF/PNG. Overlays are drawn by the regular page renderer for every slot whose card has a plan key
(§4.3); there is no separate batch export screen (`exportBatchPDF` = regular `exportPDF`).

---

## 3. State and actions

### 3.1 BatchImportModel
| Property | Default | Rule |
|---|---|---|
| `showFilePicker` | false | |
| `fileName?` | nil | set on successful read |
| `table?` | nil | parsed table |
| `failureMessage?` | nil | read-phase error (card) |
| `fatalError?` | nil | unexpected error (alert) |
| `frontTemplate`, `backTemplate`, `qrTemplate` | "" | any set → `validationMessage = nil` |
| `templateFrontImage?`, `templateBackImage?` | nil | decoded art |
| `validationMessage?` | nil | generate-phase error |
| `canGenerate` | — | `table != nil && !table.isEmpty && templateFrontImage != nil && validationMessage == nil` |

### 3.2 `makeProject` (BGS:70-134)
1. `validateRowCapacity(rows)`: > 200 → `tooManyRows(count, 200)`; 0 → `emptyFile`.
2. `columns = Set(table.columns)`. Validate front/back text templates with `validate`. QR template: `validate`, then must be
   `isQRTemplate` else `invalidTemplate("QR template must be {qr:…}")`.
3. Store front art once (preferred name "batch-front"); back art once ("batch-back") if given.
4. For row index i (sequence = i + 1):
   - `frontText = renderText(front, row, seq, columns)` if template;
   - `backText = renderText(back, row, seq, columns)` if template;
   - `qr = qrPayload(qrTemplate, row, seq)` if template;
   - card: `kind`, `order = i`, front file = front art, back file = back art ?? front art;
   - `batchFrontPlanKey = encode(text: frontText, qr: nil)`; `batchBackPlanKey = encode(text: backText, qr: qr)`.
     (QR always on the BACK face.)
5. Settings: `baseSettings` if given, else defaults with `applyMarginPreset(.balanced)`.
6. `PrintProject(name: name.isEmpty ? "Batch" : name, mode, settings, cards)`.
Placements are identity (no suggested placement for batch art).

### 3.3 Plan-key codec (BR:245-268) — new file e.g. `src/domain/batch/overlayPlan.ts`
- `encode(text?, qr?)`: parts = ["t:" + text] if text != nil, ["q:" + qr] if qr != nil; join with `"\u0001"`.
  (nil, nil) → `""` — an empty string IS stored on the card.
- `decode(key)`: empty → null. Split on `"\u0001"`; part starting `t:` → text = rest; `q:` → payload = rest (later parts win).
  Neither → null. Returns `{text, qrPayload, textPosition: 'bottomBar', qrCorner: 'topRight'}`.
  Position and corner are constants: they are NOT stored and NOT user-selectable (enums exist but are unused, §7).

---

## 4. Algorithms not yet ported

### 4.1 Safe-area rect (BR:60-64)
`inset = mmToPoints(max(0, safeAreaMM))`; `safe = cardRect` inset by `inset` on all sides; if `safe.width > 4 && safe.height
> 4` use it, else use `cardRect`. All overlay drawing stays inside `safe`.

### 4.2 Overlay drawing (BR:70-92, 98-141, 228-240)
Called per slot after the card image is drawn, INSIDE the same graphics state as the image (so the back-face flip transform
from `flipBackHorizontally/Vertically` also mirrors text and QR; see §7). Order:
1. QR (if payload non-empty): `side = safe.width * 0.32`; build image (§4.4); if nil skip. Place with margin
   `m = mmToPoints(0.6)`: topLeft `(safe.minX+m, safe.minY+m)`; topRight `(safe.maxX−side′−m, safe.minY+m)` (default);
   bottomRight `(safe.maxX−side′−m, safe.maxY−side′−m)`; bottomLeft `(safe.minX+m, safe.maxY−side′−m)`, where `side′` is the
   final image side (≤ requested side).
2. Text (if non-empty), by position (default `bottomBar`):
   - `top`: rect `(safe.minX, safe.minY, safe.width, min(safe.height*0.22, mm(9)))`, size 8.5 pt, no background;
   - `bottom`: bottom strip fraction 0.20, size 8.5 pt, no background;
   - `bottomBar` (used): bottom strip fraction **0.24**, size **9 pt**, white rounded-rect background (radius 1.5 pt) filling
     the strip.
   Bottom strip: `h = min(safe.height*fraction, mmToPoints(11))`, rect `(safe.minX, safe.maxY − h, safe.width, h)`.
3. Text layout (`drawText`):
   - Font: system font, weight semibold, colour black. Paragraph: centred, base direction RIGHT-TO-LEFT, word wrapping.
   - Fit: `size = fontSize`; loop while `size ≥ 5`: measure the wrapped text at `size` with max width `rect.width − 2`
     (unbounded height); if `height ≤ rect.height && width ≤ rect.width − 2` → stop; else `size −= 0.5`. If no size ≥ 5 fits,
     DRAW NOTHING (never clip mid-glyph).
   - Clip to `rect`; draw in `rect` inset 1 pt horizontally, top-aligned (UIKit `draw(in:)` starts at the rect top).
   Worked example: unified card 85.60 × 53.98 mm, safe area 2.5 mm → safe ≈ 228.5 × 138.0 pt; bottom bar h =
   min(33.1, 31.18) = 31.18 pt (11 mm); QR requested side ≈ 73.1 pt.
   Browser equivalent: canvas `ctx.direction = 'rtl'`, `ctx.font = '600 {size}px system-ui'`, `textAlign = 'center'`;
   implement greedy word wrap (split on whitespace, add words while `measureText(line).width ≤ maxW`; a single word wider than
   maxW forces a smaller size); line height = `size × 1.2` (UIKit system-font line height ≈ 1.19 × size; use measured
   `fontBoundingBoxAscent+Descent` when available). Arabic shaping and bidi come from the canvas text engine. In PDFs render the
   text block as a raster via the existing text rasteriser (`textToPng`, `src/services/image/render.ts`) extended to
   multi-line, at 600 dpi, placed in the same rect.

### 4.3 Where overlays are drawn (PDFExportService:80-97; ImageExportService uses the same `drawPage`)
For each slot with an image: draw image (with back flip transform if applicable) → `key = isFront ? batchFrontPlanKey :
batchBackPlanKey` → `decode(key)` → if plan: `drawOverlay(plan, slot.rect, settings.safeAreaMM)` → restore state.
Applies to PDF export, PNG export AND on-screen previews. Implement in `cardPageOps` (`src/services/pdf/pagePlan.ts`) as
draw ops so PDF and canvas share it.

### 4.4 QR code (BR:146-224) — Apple: CoreImage `CIQRCodeGenerator`
Swift pipeline:
1. `qrMatrix(payload)`: CI filter, `inputMessage = UTF-8 bytes of payload`, `inputCorrectionLevel = "M"`. CI picks the
   smallest version that fits and its own mask. CI output includes a 1-module white border: strip it (rows/cols 1…n−2).
   Validate: size ≥ 21, `(size − 21) % 4 == 0`, square. Dark = byte < 128.
2. `qrCodeImage(payload, sidePoints)`: nil if payload empty or `sidePoints < 12` or no matrix.
   `modules = n`; `totalUnits = n + 2 × 4` (quiet zone **4 modules**, ISO/IEC 18004); `unit = floor(sidePoints / totalUnits)`;
   `final = unit × totalUnits`; nil if `unit < 1`. Image `final × final` at 1 px per point: white fill, black `unit × unit`
   squares at `((4 + col)·unit, (4 + row)·unit)` for dark modules.
Browser equivalent: an ISO 18004 encoder, byte mode, ECC level M, automatic smallest version (1–40), automatic mask by the
four penalty rules; recommended dependency `qrcode-generator` (MIT, no deps) with `typeNumber = 0`, `'M'`, and UTF-8 bytes
(`qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8']`). Matrices may differ from CI in mask choice; that is fine
(tests compare determinism, decodability and geometry, not CI's exact bits). Draw modules as vector rectangles in the PDF
(crisper than CI's 72-dpi raster) with the same unit/quiet-zone geometry.
Reference ECC-M byte-mode capacities (bytes) for sizing checks: v1 14, v2 26, v3 42, v4 62, v5 84, v6 106, v7 122,
v8 152, v9 180, v10 213. Arabic letters are 2 bytes in UTF-8 ("أحمد|ID-0001" = 16 bytes → version 2, 25 modules).
Module count = 17 + 4 × version.

---

## 5. Strings
Reuse: `common.cancel`, `common.ok`, `editor.bulk.csv`.

| key | ar | en |
|---|---|---|
| batch.title | استيراد دفعات CSV | CSV Batch Import |
| batch.step1 | ١ · ملف البيانات | 1 · Data file |
| batch.step1.body | اختر ملف CSV بصيغة UTF-8 (فاصل فاصلة أو فاصلة منقوطة). لملفات Excel: استخدم «حفظ باسم ← CSV UTF-8» أولاً — لا يقرأ التطبيق XLSX مباشرة. | Pick a UTF-8 CSV file (comma or semicolon separated). For Excel workbooks use “Save As → CSV UTF-8” first — XLSX is not read directly. |
| batch.chooseFile | اختيار ملف CSV | Choose CSV file |
| batch.readOk | تم قراءة {rows} صفوف × {columns} أعمدة بنجاح. | Read {rows} rows × {columns} columns. |
| batch.step2 | ٢ · ربط الحقول بالأعمدة | 2 · Bind fields to columns |
| batch.columns | الأعمدة المكتشفة | Detected columns |
| batch.frontText | نص الوجه المتغير (اختياري) | Variable front text (optional) |
| batch.frontText.placeholder | مثال: {name} — بطاقة رقم {seq:0004} | e.g. Card {seq:0004} · {name} |
| batch.backText | نص الظهر المتغير (اختياري) | Variable back text (optional) |
| batch.backText.placeholder | مثال: سجل: {id} | e.g. Record: {id} |
| batch.qr | رمز QR (اختياري) | QR code (optional) |
| batch.qr.placeholder | {qr:{name}\|{id}} | {qr:{name}\|{id}} |
| batch.syntax | الصيغة: {اسم_العمود} قيمة متغيرة · {seq:0004} ترقيم تسلسلي بأربعة خانات · {qr:…} رمز QR يمكن أن يحتوي حقولاً بداخله. | Syntax: {column} variable value · {seq:0004} zero-padded sequence · {qr:…} QR code which may embed fields. |
| batch.frontArt | قالب الوجه | Front art |
| batch.backArt | قالب الظهر | Back art |
| batch.frontArt.a11y | اختيار صورة قالب الوجه المشترك | Choose shared front artwork |
| batch.backArt.a11y | اختيار صورة قالب الظهر المشترك | Choose shared back artwork |
| batch.generate | توليد مشروع الدفعة ({count} بطاقة) | Generate batch project ({count} cards) |
| batch.generate.hint | ينشئ بطاقة لكل صف ويجهز PDF كاملاً | Creates one card per row and prepares the full PDF |
| batch.importFailed | تعذر الاستيراد | Import failed |
| batch.defaultName | دفعة | Batch |
| batch.err.notCsv | الملف «{name}» ليس CSV. لملفات Excel: افتحه واختر «حفظ باسم ← CSV UTF-8» ثم أعد الاختيار. | “{name}” is not a CSV. For Excel workbooks open it and choose “Save As → CSV UTF-8”, then re-pick. |
| batch.err.tooManyRows | الملف يحتوي {count} صفاً والحد الأقصى {max} بطاقة للمشروع الواحد. قسّم الملف إلى ملفات أصغر. | The file has {count} rows; the maximum per project is {max}. Split it into smaller files. |
| batch.err.tooLarge | حجم CSV أكبر من ٢ ميغابايت. قسّم الملف إلى دفعات أصغر. | CSV exceeds 2 MB. Split it into smaller batches. |
| batch.err.empty | الملف فارغ أو بلا صفوف بيانات. | The file is empty or has no data rows. |
| batch.err.notUtf8 | ترميز الملف ليس UTF-8. أعد تصديره بصيغة CSV UTF-8. | The file is not UTF-8. Re-export it as CSV UTF-8. |
| batch.err.columnCount | السطر {line} يحتوي عدداً مختلفاً من الحقول عن رأس الجدول. صحّح الملف أو أعد التصدير. | Line {line} has a different field count than the header. Fix the file or re-export. |
| batch.err.quotes | علامات اقتباس غير صحيحة في السطر {line}. | Malformed CSV quotes at line {line}. |
| batch.err.duplicateColumn | يوجد عمودان بنفس الاسم في رأس الجدول. | Two columns share the same name in the header. |
| batch.err.needFrontArt | اختر صورة قالب الوجه أولاً. | Pick the shared front artwork first. |
| batch.err.tooManyRowsShort | {count} صف يتجاوز حد {max} بطاقة. | {count} rows exceed the {max}-card limit. |
| batch.err.notCsvShort | «{name}» ليس CSV. | “{name}” is not CSV. |
| batch.err.unknownColumn | القالب يشير إلى عمود «{column}» غير موجود في الملف. | A template references “{column}” which doesn't exist in the file. |
| batch.err.invalidTemplate | قالب غير صالح ({reason}). | Invalid template ({reason}). |
| batch.err.templateImage | تعذّر قراءة صورة القالب. | Couldn't read the template image. |
| batch.position.top | نص أعلى | Top text |
| batch.position.bottom | نص أسفل | Bottom text |
| batch.position.bottomBar | شريط سفلي للظهر | Bottom bar |
| batch.corner.topLeft | الزاوية العلوية اليسرى | Top left |
| batch.corner.topRight | الزاوية العلوية اليمنى | Top right |
| batch.corner.bottomRight | الزاوية السفلية اليمنى | Bottom right |
| batch.corner.bottomLeft | الزاوية السفلية اليسرى | Bottom left |

`{reason}` values come from `BatchFieldError` reasons (English, e.g. "QR template must be {qr:…}"); not localized in Swift.
The `batch.position.*` / `batch.corner.*` keys are unused in the Swift UI (enums only); omit unless §7 Q1 adds a picker.

---

## 6. Tests to port (missing in TS by name)
| Swift test | Asserts |
|---|---|
| testImportErrorsShowActualValues | `csvMessage(inconsistentColumnCount(37), "cards.csv")` contains "37"; `fieldMessage(unknownColumn("missing_name"))` contains "missing_name". |
| testEditingTemplateAllowsRetryAfterGenerationError | CSV "name\nAli\n" loaded; `generateProject(.unified)` with no art → `validationMessage` non-nil; set `frontTemplate = "{name}"` → `validationMessage` nil. |
| testReidentifyingCardsPreservesVariableData | `reidentifiedCard` keeps `batchFrontPlanKey "t:علي"` and `batchBackPlanKey "q:123"`, new id. |
| testVersionOneQRIsSupported | matrix for "1" has 21 rows. |
| testRenderedQRDecodesTheActualArabicPayload | image for "أحمد\|ID-0001" at side 240 decodes (use `jsQR` in tests or a round-trip decoder) back to the same string. |
| testTwoHundredOneRowsRefusedWithExplicitLimit | `validateRowCapacity(201)` throws `tooManyRows(201, 200)`. |
| testExactlyTwoHundredRowsPassCapacityGate | `validateRowCapacity(200)` passes. |
| testNonCSVFileExtensionRefusedWithExcelGuidanceTriggeringError | "employees.xlsx" → `notCSV("employees.xlsx")`; "staff.csv" passes. |
| testFiftyRowFixtureBuildsCardsMatchingLayoutEnginePageCount | 50-row CSV (`name,id`, 8 Arabic names cycled, id `ID-0001`…), templates front "{name} · {seq:0004}", back "سجل {id}", QR "{qr:{name}\|{id}}" → 50 cards, orders 0…49; layout front pages == back pages, > 1, total front slots 50; pages == ceil(50/8) = 7 (A4 fits 8 unified). |
| testArabicOverlayTextSurvivesIntoRenderableAttributedStringsUnclipped | card[3] front plan decodes to text `"زينب الساعدي · 0004"`; the shaped text is non-empty and measures > 0 width (web: canvas `measureText` > 0 and wrap returns all characters). |
| testQRMatrixHashMatchesPreGeneratedReference | matrix for "أحمد\|ID-0001": ≥ 21, square, dark at [0][0], [0][n−1], [n−1][0]; same payload → same hash; "مختلف\|ID-9999" → different hash. |
| testQuietZoneIsFourModulesOnAllSides | "quiet-zone-check" at side 120: `unit = floor(120/(n+8))`; the outer `4·unit` px strips on all four sides are pure white (all channels ≥ 250). |
| testSafeAreaRectNeverExceedsCardBounds | card (0,0,242,152), safe 2.5 mm → safe inside card and narrower. |
| testFiftyCardFullPDFExportCompletesUnderTenSeconds | 50-row batch, full PDF export < 10 s and 14 pages (7 sheets × front/back). Web: run in a browser-mode test or mark as a manual benchmark. |
| testAdoptingBatchKeepsGeneratedProjectNameInEditor | see S3 §6. |
CSV parser/field tests are already ported by name; the 2 MiB oversize case (DocumentStudioTests
`testOversizedCSVIsRejectedBeforeParsing`) is covered by csvParser.test.ts "rejects input over 2 MiB".

---

## 7. Open questions
1. Text position and QR corner are fixed (bottom bar, top-right) and not stored; the enums and their titles are dead code.
   Add a picker, or drop the enums in the port?
2. Overlays on the back face are drawn inside the back-flip transform, so `flipBackHorizontally` mirrors the text and the QR
   (a mirrored QR does not scan with most readers). Bug? Recommend drawing overlays after restoring the flip transform —
   needs a decision because it changes output.
3. Front template "{qr:…}" in the FRONT/BACK text fields is not rejected; `renderText` treats it as text. Intended?
4. CIQRCodeGenerator ECI behaviour for UTF-8 is not documented; confirm the web encoder should emit plain byte mode without
   an ECI header (most phone scanners auto-detect UTF-8).
5. The QR is rasterised at 1 px per point in Swift (72 dpi image scaled by the PDF viewer). The web port proposes vector
   modules — confirm.
6. Generating from a `mixed` editor turns it into a single-kind project; confirm (Swift does this silently).
