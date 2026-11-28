# S7 — Document studio (Iraqi ePassport, driving licence, A4/A5, custom, PDF)

Swift sources: `Views/DocumentStudioView.swift` (DSV), `Services/DocumentPrintService.swift` (DPS),
`Services/DocumentFileStore.swift` (DFS), `Models/DocumentJob.swift` (model + `DocumentPrintLayout`),
`Views/Components/DocumentScannerView.swift` (scanner), passport/documents parts of `ProjectEditorViewModel.swift` and
`ModesHomeView.swift`.

Ported already: model `src/domain/models/documentJob.ts`; layout/plan/draw `src/domain/documents/layout.ts`
(`documentPrintLayout`, `documentPlan`, `originalPdfPageSize`, `documentPageOps`, `DocumentLayoutError` keys
`documents.error.*`); PDF export `exportDocumentPdf` (`src/services/pdf/export.ts`, vector PDF pages via pdf-lib);
PDF blob size cap `MAX_PDF_BYTES = 50 MiB` (`src/services/storage/blobStore.ts`).
Not ported: the screen, PDF import validation, raster page preview of PDF sources, the document scanner.

---

## 1. Screens and navigation

### 1.1 Entry (MHV:41-49)
- Home `passport` card (icon book.closed) → new VM(mode: .passport): `documentJob = DocumentJob(.passportOpenPortrait)`
  (margin 10, gap 6, copies 1, all toggles off).
- Home `documents` card (icon doc.on.doc) → new VM(mode: .documents): `documentJob = DocumentJob(.a4)` (marginMM **0**).
- Both: `cards = []`; on disappear of the pushed screen home refreshes (S3 §1.2).
- Resume/library → same screen with the saved project (router S3 §1.3).

### 1.2 DocumentStudioView (DSV:36-161)
A grouped form (iOS `Form`). Nav title = mode display name (inline). `job` = `project.documentJob ?? DocumentJob(.a4)`;
writes go to `project.documentJob?.<field>` (no-op if nil).

Section A (no header):
1. Label with icon (book.closed if `template.isPassport` else doc.on.doc) and mode display name (title2 bold).
2. Footnote `docs.intro`.
3. Text field `docs.projectName` bound to `projectName`.
4. Button with download icon: label `docs.saved` when `lastSavedAt != nil && !hasUnsavedChanges`, else `docs.saveNow`;
   action `saveProject()`; disabled when `!hasAnySelectedImage` (= no pages).

Section B `docs.section.size`:
1. Picker `docs.template` over ALL 7 templates (both modes): passportData, passportOpenPortrait, passportOpenLandscape,
   drivingLicense, a4, a5, custom (titles `docTemplate.*`). On change to `a4` → `marginMM = 0` (other changes keep margin).
2. If `custom`: number fields `docs.customWidth` → `customWidthMM`, `docs.customHeight` → `customHeightMM` (placeholder "mm",
   0–2 fraction digits, width 90, trailing).
3. Monospaced headline `"%.2f × %.2f mm"` of `job.sizeMM` (template size or custom).
4. If the template has a source URL: link `docs.sizeReference` → PRADO page (passport:
   `https://www.consilium.europa.eu/prado/en/IRQ-AO-04001/index.html`; licence:
   `https://www.consilium.europa.eu/prado/en/IRQ-FO-01001/index.html`).
5. If passport: orientation diagram (§1.4) + footnote `docs.passportNote`.
6. Toggle `docs.keepPdfSizes` ↔ `originalPDFPages`.
7. Only when `originalPDFPages == false`: picker `docs.paper` ↔ `project.settings.paperSize` (A5, A4, A3, US Letter,
   US Legal); toggle `docs.landscape` ↔ `landscapePaper`; number fields `docs.margin` ↔ `marginMM`, `docs.gap` ↔ `gapMM`.
8. Stepper `docs.copies{n}` ↔ `copies`, range **1…200**, step 1.
9. Toggle `docs.border` ↔ `showBorder`.

Section C `docs.section.files`:
1. Photo picker (images, max selection `max(1, 100 - pages.count)`) label `docs.addImages`; disabled if busy or pages ≥ 100.
2. Button `docs.importPdf` → system file importer (PDF only); disabled if busy or pages ≥ 100.
3. Button `docs.scan` → scanner sheet; shown only when the device supports document scanning; disabled if busy.
4. While busy: progress view `docs.preparing`.
5. One row per page (index i): icon (doc.text for PDF source, photo for image), text `docs.pageN{i+1}`, then buttons:
   - crop (image sources only, a11y `docs.adjustCrop`) → page edit sheet (§1.3);
   - rotate (a11y `docs.rotate`): `quarterTurns = ((qt % 4) + 1) % 4`;
   - move up (only i > 0, a11y `docs.moveUp`): swap pages i and i−1;
   - delete (destructive, a11y `docs.remove`): remove page i (no confirmation).

Section D `docs.section.preview`:
1. Preview image (aspect fit, max height 480, full width, white background) when available.
2. If no pages: secondary text `docs.preview.empty`.
3. If `previewError`: warning label (orange triangle) with the message.
4. If `pageCount > 1`: stepper `docs.preview.page{n, total}` ↔ `previewPage`, range 0…pageCount−1.
5. Footnote `docs.preview.guide`.

Bottom bar (material): [Print (bordered, printer) `common.print`] [Export PDF (prominent) `docs.exportPdf`].
Disabled when busy, or `previewError != nil`, or no pages.

Alert title `common.unableToComplete`, OK `common.ok`, message `errorMessage`.
Lifecycle: disappear / scene not active → `persistOnExit()`.

### 1.3 Page edit sheet (DSV:136-154) — image pages only
Nav stack, confirmation toolbar button `docs.done` closes it. Content:
1. Toggle `docs.fillFrame` ↔ page `fillFrame` (default false).
2. `ImageAdjustmentView` (S3 §1.10) with: file = image name; aspect = `qt even ? w/h : h/w` of `job.sizeMM`;
   placement binding = page `placement`; `onReplace` = save enhanced image as a new file and set this page's source to
   `.image(newName)` (only this page — differs from the card editor which replaces every reference); save error →
   `errorMessage`, returns nil.
Note: the placement is only used when `fillFrame` is ON (§4.4); with fill OFF the image is always fitted and the
placement is ignored at print time even though the adjust UI lets the user move it.

### 1.4 Passport diagram (DSV:169-182)
Frame: width `vertical ? 110 : 170`, height `passportData ? 95 : 155`, where `vertical = template == passportOpenPortrait`.
- passportData: one page tile.
- passportOpenPortrait: two tiles stacked vertically (2 pt gap).
- passportOpenLandscape: two tiles side by side.
Tile: rounded 5, teal 12 % fill, teal 1 pt stroke, person.text.rectangle icon. A11y `docs.diagramA11y`.

### 1.5 Scanner sheet → §4.2.

### 1.6 States
- Empty: no pages → preview text `docs.preview.empty`, export disabled, save disabled.
- Busy (import/export): file buttons disabled, spinner.
- Preview error (e.g. size does not fit paper, image missing, unreadable PDF) → warning label; export disabled.

---

## 2. User flows

### F1 Add images from library
1. Pick up to `100 - pages` images. busy = true.
2. Sequentially for each item: load bytes (nil → `imageDecodingFailed`); off-main decode (S3 §4.3) and store the image;
   check cancellation; `append([DocumentPage(.image(name))])` → guard `pages + 1 ≤ 100` else
   `invalidProject(docs.limit.sourcePages)`; then `saveProject()`.
3. First error stops the loop; pages added before the error stay; `errorMessage` = error text.
4. busy = false, selection cleared.

### F2 Import PDF
1. System file importer (PDF). busy = true.
2. Off-main `DocumentFileStore.importPDF(url)` (§4.1) → one `DocumentPage(.pdf(name, page: k))` per page, k = 1…n.
3. `wasEmpty = pages.isEmpty`; append (≤100 total else `docs.limit.sourcePages`) + save.
4. If `wasEmpty && mode == .documents` → `originalPDFPages = true` (passport mode never auto-enables it).
5. Errors → `errorMessage`.

### F3 Scan with camera
1. Scanner sheet; cancel → close; failure → close + `errorMessage`.
2. Complete with images: busy; guard `images + pages ≤ 100` else `invalidProject(docs.limit.pages)`; for each image: store
   off-main, append (+save).

### F4 Arrange
Rotate / move up / delete per §1.2 C5. Each mutation triggers autosave (500 ms) and preview refresh.

### F5 Preview refresh (`task(id: PreviewRequest(job, paper, previewPage))`)
On any change of the job, the paper size or the selected page (and on appear):
1. Off-main: `plan = DPS.plan(project)`; if no pages → `(0, nil)` else render page `min(previewPage, count-1)` (§4.3).
2. If cancelled → drop. Success: `pageCount = count`; `previewPage = min(index, max(0, count-1))`; `preview = image`;
   `previewError = nil`. Error: `preview = nil`, `previewError = message`.
Web: debounce ~150 ms; render in a worker; abort stale runs.

### F6 Export / Print
1. `busy = true`; `saveProject()`; snapshot project.
2. Off-main `exportDocumentPdf(job, paper, title: project.name)`.
3. Print → system print sheet, job name = project name, **single-sided**; Export → share sheet with the PDF.
4. Errors → `errorMessage`; busy false at the end.

### F7 Template switch
- Switching to `a4` resets margin to 0. Switching away keeps the current margin.
- `custom` reveals width/height fields (defaults 100 × 150 mm).
- Size errors appear only in the preview error (and export throws the same error).

---

## 3. State and actions

| View state | Default | Rule |
|---|---|---|
| `photos` | [] | triggers F1 |
| `showFiles`, `showScanner` | false | sheets |
| `busy` | false | import/export in progress |
| `preview` | nil | rendered raster of one output page |
| `previewError` | nil | blocks export |
| `previewPage` | 0 | clamped after each render |
| `pageCount` | 0 | from plan |
| `editingPage` | nil | page edit sheet |
| `shareURL` | nil | share sheet |

VM pieces (S3 §3): `project.documentJob`, `project.settings.paperSize`, `projectName`, `saveProject`, `persistOnExit`,
`hasAnySelectedImage` (true iff `documentJob.pages` non-empty), `lastSavedAt`, `hasUnsavedChanges`, `errorMessage`.
Default name on save: `"{mode display name} · {createdAt short date/time}"`.

Ported functions and their Swift rules (for checking only):
- `documentPrintLayout(job, paper)` (DocumentJob.swift:87-119): size 10…420 mm both axes, finite; margin 0…40; gap 0…30;
  copies 1…200; pages ≤ 100; pages×copies ≤ 200 else `documents.error.invalidDimensions` (Swift message
  `docs.error.check`). Sheet = paper (swapped if landscape). Available = sheet − 2·margin; size must fit (+1e-6) else
  `documents.error.doesNotFit`. `columns = min(10, max(1, floor((availW+gap)/(w+gap) + 1e-7)))`, rows likewise max 20.
  Capacity = cols×rows; `left = (sheetW − (cols·w + (cols−1)·gap))/2`. Index i over pages×copies: cell = i % capacity (new
  page at 0); **column = cols − 1 − cell % cols (fills right-to-left)**; row = cell / cols; rect x = left + col·(w+gap),
  y = margin + row·(h+gap); `pageIndex = i % pages.count`.
- `documentPlan` original-size mode (DPS:63-90): copies 1…200, pages ≤100, pages×copies ≤200 (Swift message English-only
  "200 pages maximum"); every page must be a readable PDF page else `documents.error.originalPdfOnly`; size = crop box,
  swapped when `(qt%4 + sourceRotation) % 2 != 0`, `sourceRotation = ((rotate/90) % 2 + 2) % 2`; size must be 0 < s ≤ 10000
  else `readFailed(name)`. Output order: for copy in copies, for page in pages.
- `documentPageOps` (DPS:104-145): white page; per slot: clip; rotate by qt·90° around slot centre; `size` = slot size
  (swapped for odd qt). Image: ratio = fill ? max(sw/iw, sh/ih) : min(…); placement = fill ? normalized(page.placement) :
  identity; drawn = image·ratio·scale; origin = −drawn/2 + offset·size. Missing image → `missingImage`. PDF: draw crop box
  aspect-fit into `size` (`getDrawingTransform(.cropBox, preserveAspectRatio: true)`); unlocked/printable/index checks else
  `readFailed`. Border (if `showBorder`): stroke slot inset 0.075 mm, width 0.15 mm, black, outside the rotation.

---

## 4. Algorithms not yet ported

### 4.1 PDF import validation (DFS:18-53)
Input: a user-picked file. Output: list of `DocumentPage(.pdf(storedName, page: k))`, k = 1…n.
1. File must be a regular file of size ≤ **50 × 1024 × 1024** bytes (checked before reading).
2. Parse. Reject when: unparsable; locked (`isUnlocked == false`, i.e. needs a user password); printing not allowed
   (`allowsPrinting == false`); page count not in **1…100**.
3. Every page media box must be finite, > 0 and ≤ **10 000 pt** on both axes.
4. Store bytes unchanged as `"{UUID}.pdf"` in the PDF store; names are validated (no path traversal: `../private.pdf` must
   throw).
5. Any rejection → `invalidProject(docs.error.invalidPdf)`.
Apple dependency: CoreGraphics `CGPDFDocument` (`isUnlocked`, `allowsPrinting`).
Browser equivalent: `PDFDocument.load(bytes)` from pdf-lib (already a dependency) WITHOUT `ignoreEncryption` — it throws on
any encrypted file, which covers "locked" and "printing not allowed" (stricter: owner-password-only PDFs that iOS accepts
are rejected; see §7). Then check `getPageCount()` in 1…100 and each `getMediaBox()` dims. Store via the blob store
(`.pdf` extension, `MAX_PDF_BYTES`).

### 4.2 Document scanner (VisionKit) — Apple-only
What VisionKit does (`VNDocumentCameraViewController`): live camera UI, automatic document edge (quadrilateral) detection,
auto/manual shutter, perspective correction to a rectangle, optional colour/greyscale filter, multi-page capture; returns
one corrected image per page in capture order; separate cancel and failure callbacks. `isSupported` false on simulators /
devices without a camera.
Consumers: card picker (uses page 1 only, S3 §1.9) and document studio (all pages, F3).
Browser equivalent (one line): `<input type="file" accept="image/*" capture="environment">` (one photo per pick) followed by
an optional manual 4-corner crop with perspective warp; "supported" = always (desktop falls back to a file picker).
Perspective warp algorithm (for the optional crop step):
1. User places 4 corners `p0..p3` (TL, TR, BR, BL) in source pixels (default = image corners).
2. Output size: `W = round(max(|p1−p0|, |p2−p3|))`, `H = round(max(|p3−p0|, |p2−p1|))`, then cap to 24 MP (scale down
   both by `sqrt(24e6/(W·H))` if needed).
3. Solve the homography `H` mapping destination `(0,0),(W,0),(W,H),(0,H)` → `p0..p3` (8 unknowns, 8 linear equations
   `x' = (h0x + h1y + h2)/(h6x + h7y + 1)`, `y' = (h3x + h4y + h5)/(h6x + h7y + 1)`; Gaussian elimination).
4. For each destination pixel, map through `H`, sample the source bilinearly; outside → white.
5. Output JPEG/PNG to the normal import path.
Automatic edge detection is out of scope for parity v1 (§7).

### 4.3 Raster page preview (DPS:45-61) — needs a PDF rasteriser for PDF sources
Render one planned output page to an image: scale = `min(120/72, sqrt(max(1, maxPixels) / (w·h)))` with
`maxPixels = 4 000 000` (thumbnails use 100 000), opaque white; draw with `documentPageOps`. Image sources can use the
existing canvas executor (`src/services/image/canvasOps.ts`). PDF sources need page rasterisation, which pdf-lib cannot do.
Browser equivalent (one line): add `pdfjs-dist` (lazy-loaded, worker) to rasterise the source page into the slot, OR render
the exported PDF blob in an `<iframe>`/`<object>` for preview (no per-page control on iOS). Decision needed (§7).

### 4.4 Placement semantics with `fillFrame`
fill OFF: image aspect-fitted (letterboxed) in the slot, placement ignored. fill ON: aspect-filled, then
`normalized(placement)` scale/offset applied (offset fraction of the rotated slot size). Ported in `documentPageOps`.

---

## 5. Strings
Reuse: `common.print`, `common.ok`, `common.unableToComplete` (S6), `documents.error.*` keys (must be defined; Swift texts
below), paper names (S3).

| key | ar | en |
|---|---|---|
| docs.intro | صورك وملفاتك تُعالج على الجهاز وتُحفظ تلقائياً في المشاريع. | Images and files are processed on-device and saved automatically in Projects. |
| docs.projectName | اسم المشروع | Project name |
| docs.saved | محفوظ في المشاريع | Saved in Projects |
| docs.saveNow | حفظ الآن | Save now |
| docs.section.size | القياس والترتيب | Size and arrangement |
| docs.template | القالب | Template |
| docs.customWidth | العرض بالملم | Width in mm |
| docs.customHeight | الارتفاع بالملم | Height in mm |
| docs.sizeReference | مرجع القياس: PRADO | Size reference: PRADO |
| docs.passportNote | صفحة البيانات ١٢٥ × ٨٨ ملم. قياس الجواز المفتوح اسمي لصفحتين؛ قد يختلف عند المفصل والتجليد. استعمل صورة مقصوصة على حواف المستند، وراجع أول طبعة بالمسطرة. | Data page: 125 × 88 mm. The open spread is nominal for two pages; hinges and binding can vary. Crop the source to document edges and measure the first print. |
| docs.keepPdfSizes | احتفظ بأبعاد صفحات PDF الأصلية | Keep original PDF page sizes |
| docs.paper | ورق الطباعة | Paper |
| docs.landscape | الورقة أفقية | Landscape paper |
| docs.margin | هامش الورقة بالملم | Margin in mm |
| docs.gap | الفاصل بالملم | Gap in mm |
| docs.copies | عدد النسخ: {count} | Copies: {count} |
| docs.border | إطار أسود رفيع | Thin black border |
| docs.section.files | الملفات والصور | Files and images |
| docs.addImages | إضافة صور | Add images |
| docs.importPdf | استيراد PDF | Import PDF |
| docs.scan | مسح بالكاميرا | Scan with camera |
| docs.preparing | جارٍ التجهيز… | Preparing… |
| docs.pageN | المستند {n} | Document {n} |
| docs.adjustCrop | ضبط قص المستند | Adjust document crop |
| docs.rotate | تدوير المستند | Rotate document |
| docs.moveUp | نقل للأعلى | Move up |
| docs.remove | حذف المستند | Remove document |
| docs.section.preview | معاينة الطباعة | Print preview |
| docs.preview.empty | أضف صورة أو ملف PDF لعرض المعاينة. | Add an image or PDF to see the preview. |
| docs.preview.page | الصفحة {n} من {total} | Page {n} of {total} |
| docs.preview.guide | اطبع بالحجم الفعلي 100% وأوقف ملاءمة الصفحة والتكبير بلا حواف. التطبيق لا يصغّر المستند ليلائم الورق. راجع جودة الصورة والاتجاه والحواف في المعاينة. | Print at Actual Size / 100%. Disable fit-to-page and borderless enlargement. Documents are never silently reduced. Review image quality, orientation and edges in the preview. |
| docs.exportPdf | تصدير PDF | Export PDF |
| docs.fillFrame | ملء الإطار بالقص | Fill frame by cropping |
| docs.done | تم | Done |
| docs.diagramA11y | رسم توضيحي لاتجاه الجواز | Passport orientation diagram |
| docs.limit.sourcePages | الحد الأقصى ١٠٠ صفحة مصدر. | At most 100 source pages. |
| docs.limit.pages | الحد الأقصى ١٠٠ صفحة. | At most 100 pages. |
| docs.error.invalidPdf | اختر PDF صالحاً ومسموح الطباعة، غير مقفل، حتى ٥٠ ميغابايت و١٠٠ صفحة. | Use an unlocked, printable PDF, up to 50 MB and 100 pages. |
| documents.error.invalidDimensions | راجع القياسات والهوامش. الحد الأقصى ٢٠٠ مستند بعد التكرار. | Check dimensions and margins. At most 200 documents after copies. |
| documents.error.doesNotFit | القياس الحقيقي لا يلائم الورقة والهوامش. اختر ورقاً أكبر أو غيّر الاتجاه أو قلّل الهوامش؛ لن يصغّر التطبيق المستند تلقائياً. | Actual size exceeds the paper and margins. Choose larger paper, change orientation or reduce margins. Documents are never silently shrunk. |
| documents.error.originalPdfOnly | وضع أبعاد PDF الأصلية يقبل صفحات PDF فقط. أوقفه لترتيب الصور معها. | Original PDF size accepts PDF pages only. Turn it off to arrange images with them. |
| documents.error.pageLimit | TODO-ar (Swift is English-only: "200 pages maximum") | 200 pages maximum |
| documents.error.unreadablePdf | تعذر قراءة الملف {fileName}. | Could not read {fileName}. |
| docTemplate.passportData | الجواز · صفحة البيانات | Passport · data page |
| docTemplate.passportOpenPortrait | الجواز مفتوح · عمودي | Open passport · portrait |
| docTemplate.passportOpenLandscape | الجواز مفتوح · أفقي | Open passport · landscape |
| docTemplate.drivingLicense | إجازة السوق العراقية | Iraqi driving licence |
| docTemplate.a4 | مستند A4 | A4 document |
| docTemplate.a5 | مستند A5 | A5 document |
| docTemplate.custom | قياس مخصص | Custom size |

(`documents.error.unreadablePdf` reuses the Swift `AppError.readFailed` text.)

---

## 6. Tests to port
Equivalents already exist under different titles in `src/domain/documents/layout.test.ts` and
`src/services/pdf/exportOther.test.ts` for: passport sizes never scaled (capacities data 3 / open-portrait 1 /
open-landscape 2 / licence 8 on A4 with 9 copies), oversized template throws, copies 201 and NaN width throw, vector text
kept, original sizes with mixed sizes + rotation (300×500 and rotated 600×400 → 400×600, 4 pages with 2 copies). Rename or
add the Swift names as aliases only if the test-name grep must pass. Still missing:

| Swift test | Asserts |
|---|---|
| testInvalidAndLockedPDFsCannotBeImported | import of bytes "fake pdf" throws; store `url(for: "../private.pdf")` throws. Port against §4.1 importer + blob-name validation. Add a case: an encrypted PDF is rejected. |
| testNewDocumentModesSaveToExistingLibrary | for passport and documents: new editor VM, set `documentJob.pages = [image page]`, `persistOnExit` → library first id == editor id; total 2 projects. |
| testMissingImageBlocksPreflightBeforeExport | unified card with front "absent.jpg" not in store → preflight `canExport` false, blocking issue id `missing-files`. (Preflight, ported; test missing.) |
| testOversizedCSVIsRejectedBeforeParsing | (belongs to S8) |

---

## 7. Open questions
1. Raster preview of PDF pages needs a PDF rasteriser: add `pdfjs-dist` (new dependency, lazy chunk) or preview the exported
   PDF in an iframe? Without either, PDF-source previews cannot be drawn.
2. Encrypted PDFs that iOS opens (owner password only, printing allowed) will be rejected by pdf-lib. Accept the stricter
   rule?
3. Image placement is editable while `fillFrame` is OFF but has no effect on output. Hide the adjust view (or disable
   moves) when fill is OFF?
4. The template picker offers passport templates in Documents mode and A4 etc. in Passport mode. Keep the full list in
   both modes?
5. The original-size page-limit error is English-only in Swift; needs an Arabic text.
6. Scanner: ship manual 4-corner perspective crop in v1, or plain camera capture only? Auto edge detection would need a CV
   library (OpenCV.js ~8 MB) — recommend not in v1.
7. Imports call `saveProject()` once per added page (100 writes for a 100-page selection); the web may batch into one save
   at the end — confirm acceptable.
