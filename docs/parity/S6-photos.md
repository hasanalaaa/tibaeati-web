# S6 — Personal photos (3 × 4 cm, ten per A4)

Swift sources: `Views/PersonalPhotosView.swift` (PPV), `Services/PersonalPhotoService.swift` (PPS),
`Models/PersonalPhoto.swift` (layout maths), personal-photo parts of `ViewModels/ProjectEditorViewModel.swift` (VM).

Ported already: layout maths `src/domain/photos/layout.ts` (`PERSONAL_PHOTO_RECT`, `PERSONAL_PHOTO_BORDER_WIDTH`,
`PERSONAL_PHOTO_RECTS`, `clampedPhotoPlacement`, `photoImageRect`, `suggestedPhotoPlacement`, `photoEffectiveDPI`,
`personalPhotoSheetOps`), PDF `exportPersonalPhotosPdf` (`src/services/pdf/export.ts`), model `src/domain/models/personalPhoto.ts`.
Not ported: the screen, `prepare()` (decode + flatten + face detection), the raster sheet preview.

---

## 1. Screens and navigation

### 1.1 Entry
- Home mode card `personalPhotos` → new `ProjectEditorViewModel(mode: .personalPhotos)` (project has `personalPhoto =
  PersonalPhoto()` = no image, identity placement; `cards = []`).
- Resume / library open of a `personalPhotos` project → same screen with that project.

### 1.2 PersonalPhotosView (PPV:31-75)
Nav title `photos.title` (inline, bar visible). Scroll content max width 760, padding 20. Top to bottom:
1. Header: `photos.title` / `photos.subtitle`.
2. Specification card (elevated, LEADING aligned in Swift): ruler label `photos.spec.size` (accent, title2 bold);
   `photos.spec.layout`; footnote `photos.spec.note`; link `photos.spec.source` →
   `https://ur.gov.iq/index/show-eservice/51054/10037/org` (open in new tab, `rel="noopener noreferrer"`).
3. Import card: header `photos.import.title` (icon person.crop.rectangle); text `photos.import.body`;
   filled button (photo picker, images only): `photos.import.add` when no source image, else `photos.import.change`.
   Disabled while busy (`isImporting || isExporting`). While importing: progress `photos.import.preparing`.
   If `framingMessage` set: footnote with it. Footnote label `photos.import.onDevice` (lock.shield).
4. Crop card — only when `sourceImage` loaded (1.3).
5. Project card: name field (placeholder + a11y `photos.projectName`); button `editor.save.now` (min height 44) disabled when
   `!hasAnySelectedImage`; footnote `photos.save.note`; status label only when `lastSavedAt != nil || hasUnsavedChanges`:
   `editor.save.pending` (clock) if unsaved else `photos.save.saved` (checkmark).
6. Sheet preview card: header `photos.preview.title`; rendered A4 sheet image (aspect fit, 1 px separator border, a11y
   `photos.preview.a11y`) or a spinner (height 180) until rendered.
7. Print guide card: title `photos.guide.title` (printer icon); footnote `photos.guide.body`.
Bottom bar (material background): [Print (outline, printer icon) `common.print`] [Save PDF (filled) `export.pdf`], spinner
when exporting. Whole bar disabled + 50 % opacity when `sourceImage == nil || busy`.
Share sheet for the exported PDF. Alert title `common.unableToComplete`, OK `common.ok`, message = `errorMessage`.
Lifecycle: on disappear and when scene not active → `persistOnExit()`.

### 1.3 Crop card (PPV:111-182)
Header `photos.crop.title` (crop icon). Canvas: aspect **0.75** (3:4), max width 250, forced LTR, white background, black 1 px
border, clipped.
- Live placement during gestures: `live = {scale: p.scale * pinch, offsetX: p.offsetX + dragX / viewW, offsetY: p.offsetY +
  dragY / viewH}`; `rect = photoImageRect(imageSize, live)` (clamps internally); `factor = viewW / PERSONAL_PHOTO_RECT.width`;
  draw image at `rect * factor` (centre at `rect.mid * factor`), unscaled aspect.
- Guides overlay (toggle, default ON, not hit-testable): vertical centre line + ellipse
  `(x 0.2w, y 0.12h, w 0.6w, h 0.59h)`, teal 75 %, dash (5,4), width 1.
- Drag end: `offsetX += dx / viewW`, `offsetY += dy / viewH` → setter (clamped). Pinch end: `scale *= mag` → setter.
- A11y label `photos.crop.a11y`.
Below canvas:
- Footnote `photos.crop.hint`.
- Slider 1…4 bound to `placement.scale` (setter clamps), a11y `photos.crop.zoomA11y`.
- Row: button `photos.crop.reset` (→ identity), toggle `photos.crop.guides`.
- Row of 4 bordered nudge buttons (min height 44): left (x −0.01, a11y `photos.nudge.left`), right (x +0.01), up (y −0.01),
  down (y +0.01).
- DPI label: `dpi = Int(photoEffectiveDPI(pixelSize, placement))`; text `photos.crop.dpi{dpi}`; icon/colour warning when
  `dpi < 300` else success; when `< 300` also `photos.crop.lowDpi`.

Placement setter rule (PPV:24-29): if no `sourceImage` → ignore; else
`personalPhoto.placement = clampedPhotoPlacement(value, sourceImage.size)`.

### 1.4 Empty / loading / error states
- No image: crop card hidden; preview shows the empty sheet (ten black frames on white) once rendered; export bar disabled.
- Stored image missing (file name set, image not loadable) → `errorMessage = appError.missingImage{name}`; crop hidden.
- Importing: picker disabled, spinner text shown.

---

## 2. User flows

### F1 Import portrait
1. Pick one image. Busy = importing.
2. Load bytes (nil → `imageDecodingFailed`). Off-main: `prepare(data)` (§4.1) → save prepared image to the image store.
3. If cancelled → stop silently.
4. `sourceImage = prepared.image`; `project.personalPhoto = {imageFileName: newName, placement: prepared.placement}`.
5. `framingMessage = faceCount == 1 ? photos.framing.centered : photos.framing.manual`.
6. `saveProject()` (immediate save; VM rules in S3 §3.4).
7. Errors → `errorMessage`. Busy cleared, picker selection reset. Old image file is not deleted here.

### F2 Adjust framing
Drag/pinch/slider/nudge/reset all go through the setter (clamped). Every change to `personalPhoto` re-runs the
preview task (F4) and schedules autosave (500 ms).

### F3 Export
1. Guard `sourceImage` and not busy. 2. `saveProject()` first. 3. Snapshot placement and `project.name` (already defaulted by
   save). 4. Off-main `exportPDF(image, placement, name)` (§4.3). 5. Print → system print sheet, single-sided; Save PDF →
   share sheet. 6. Errors → `errorMessage`.

### F4 Preview refresh (`task(id: photo)`)
Each time `personalPhoto` changes (and on appear): cancel previous run; off-main load stored image and `renderSheet(image,
placement)`; if not cancelled: set `sourceImage`, `sheetPreview`; if file name set but image nil → missing-image error.
Web: debounce ~100 ms and render on an OffscreenCanvas/worker; abort stale renders.

---

## 3. State and actions

| State (view) | Default | Rule |
|---|---|---|
| `pickerItem` | nil | triggers F1 |
| `sourceImage` | nil | from F1/F4 |
| `sheetPreview` | nil | from F4 |
| `isImporting`, `isExporting` | false | `busy = either` |
| `framingMessage` | nil | set after import only (not persisted) |
| `sharedPDF` | nil | share sheet |
| `showGuides` | true | |
| live `drag`, `magnification` | 0 / 1 | gesture only |

VM pieces used: `project.personalPhoto`, `projectName`, `saveProject`, `persistOnExit`, `hasAnySelectedImage` (true when
`personalPhoto.imageFileName != nil`), `lastSavedAt`, `hasUnsavedChanges`, `errorMessage` (S3 §3).

Layout functions (all ported, `src/domain/photos/layout.ts`):
- `photoRect` = 30 × 40 mm in points; border 0.15 mm; rect i: `x = 15 + (i % 5)*37.5 mm`, `y = i < 5 ? 10 : 53 mm`.
- `clampedPlacement`: invalid size → identity; `p = normalized`; `factor = max(rw/iw, rh/ih) * p.scale`;
  `maxX = max(0, (iw*factor - rw) / (2rw))`, same Y; clamp offsets.
- `imageRect`: `factor` as above; size = image*factor; origin = rect mid − size/2 + offset*rect size.
- `suggestedPlacement(face top-left normalized, size)`: `base = max(rw/iw, rh/ih)`;
  `scale = clamp(rh*0.42 / (faceH*ih*base), 1, 4)`; `w = iw*base*scale`, `h = ih*base*scale`;
  `offsetX = w*(0.5 - face.midX)/rw`; `offsetY = (rh*0.42 - rh/2 + h*(0.5 - face.midY))/rh`; then clamp.
- `effectiveDPI = imagePxW / drawRect.width * 72` (0 if width 0).

---

## 4. Algorithms not yet ported

### 4.1 `prepare(data)` (PPS:14-45)
Inputs: file bytes. Output: `{image, placement, faceCount}`.
1. Reject: empty, `> 80 MiB` (`ImageImportService.maximumInputBytes`), or not decodable → `imageDecodingFailed`.
2. Decode with EXIF orientation applied, longest side ≤ **4096 px** (thumbnail, not the 24 MP rule of S3).
3. Flatten: new opaque canvas at the decoded pixel size, scale 1, standard (sRGB) range; fill white; draw the image.
   This is the image that is stored and printed (transparent PNGs become white-backed).
4. Face detection (Apple Vision, `VNDetectFaceRectanglesRequest`) on the decoded (unflattened) image. Failure to run is
   ignored (`try?`) → zero faces. Vision returns bounding boxes normalized 0…1 with origin BOTTOM-left; convert:
   `topLeft = {x: minX, y: 1 - maxY, w, h}`.
5. Only if exactly ONE face: `placement = suggestedPhotoPlacement(topLeftFace, decodedPixelSize)`; else identity
   (never auto-choose one person in a group photo).
Apple dependency: Vision face rectangles. What it computes: axis-aligned bounding boxes of frontal/near-frontal faces
(forehead-to-chin, ear-to-ear roughly).
Browser equivalent (one line): use the Shape Detection `FaceDetector` (`new FaceDetector({fastMode:false, maxDetectedFaces:2})`)
when present, else fall back to zero faces (manual framing); optionally a bundled MediaPipe BlazeFace model as a later upgrade.
Note: `FaceDetector` is not available in iOS Safari; on iPhone the web app will always use manual framing unless a model is
bundled (see §7).

### 4.2 `renderSheet(image?, placement)` — raster preview (PPS:47-55)
Canvas = A4 in points (595.28 × 841.89) at device scale **1.5** (≈ 893 × 1263 px), opaque, sRGB. Draw `drawSheet`:
1. Fill white.
2. For each of the 10 rects: if image: save, clip to rect, draw image at `photoImageRect(image.size, placement)` offset by
   rect origin, restore. Then stroke black, line width 0.15 mm, path = rect inset by half the line width (outer edge stays
   exactly 30 × 40 mm). High interpolation.
Web: execute `personalPhotoSheetOps` (ported) with `src/services/image/canvasOps.ts` at scale 1.5.

### 4.3 `exportPDF` — PORTED (`exportPersonalPhotosPdf`). Swift metadata for parity: title = project name, creator
"Tibaeati", subject "10 personal photos, 30 x 40 mm, A4, print at 100%"; file name descriptor "30x40mm-10-photos-A4";
one A4 page; any failure → `exportFailed(reason)` and partial file removed.

---

## 5. Strings
Reuse: `editor.save.now`, `editor.save.pending` (S3), `export.pdf`, `common.ok`, `appError.*`.

| key | ar | en |
|---|---|---|
| photos.title | الصور الشخصية | Personal Photos |
| photos.subtitle | صورة واحدة، عشر نسخ متطابقة وجاهزة للطباعة. | One portrait, ten identical photos ready to print. |
| photos.spec.size | ٣ × ٤ سم | 30 × 40 mm |
| photos.spec.layout | ١٠ صور · صفّان × ٥ · ورقة A4 · إطار أسود رفيع | 10 photos · 2 rows × 5 · A4 · thin black border |
| photos.spec.note | قياس مستخدم في معاملات عراقية، منها اللجان الطبية وعدم المحكومية. تأكد من قياس الجهة المستلمة؛ المتطلبات تختلف حسب المعاملة. | Used in Iraqi services including medical committees and no-conviction certificates. Check your receiving authority’s size requirements. |
| photos.spec.source | مصدر القياس: بوابة أور الحكومية | Size reference: Iraq’s Ur portal |
| photos.import.title | الصورة الأصلية | Original portrait |
| photos.import.body | اختر صورة فردية واضحة بخلفية بيضاء وإضاءة متوازنة. تُضبط الصورة تلقائياً مع إبقاء الملامح والألوان الأصلية. | Choose one clear portrait with a white background and even lighting. Automatic framing preserves the original features and colors. |
| photos.import.add | إضافة صورة | Add portrait |
| photos.import.change | تغيير الصورة | Change portrait |
| photos.import.preparing | جارٍ تجهيز الصورة… | Preparing portrait… |
| photos.import.onDevice | المعالجة على جهازك | Processed on your device |
| photos.framing.centered | تم توسيط الوجه تلقائياً. راجع التأطير قبل الطباعة. | Face centered automatically. Review the crop before printing. |
| photos.framing.manual | تعذّر تحديد وجه واحد بوضوح. اضبط التأطير يدوياً أو اختر صورة فردية أوضح. | Could not identify one clear face. Adjust manually or choose a clearer individual portrait. |
| photos.crop.title | ضبط التأطير | Adjust framing |
| photos.crop.a11y | معاينة قص الصورة، حرّكها أو كبّرها | Portrait crop preview. Drag or zoom to adjust |
| photos.crop.hint | حرّك الصورة أو كبّرها. اترك مساحة فوق الرأس وأظهر الكتفين. | Drag or zoom. Leave room above the head and keep shoulders visible. |
| photos.crop.zoomA11y | تكبير الصورة | Portrait zoom |
| photos.crop.reset | إعادة الضبط | Reset |
| photos.crop.guides | دليل التأطير | Framing guide |
| photos.nudge.left | تحريك لليسار | Move left |
| photos.nudge.right | تحريك لليمين | Move right |
| photos.nudge.up | تحريك للأعلى | Move up |
| photos.nudge.down | تحريك للأسفل | Move down |
| photos.crop.dpi | الدقة الفعلية بعد القص: {dpi} DPI | Resolution after cropping: {dpi} DPI |
| photos.crop.lowDpi | الصورة أقل من 300 DPI؛ اختر أصلاً أوضح أو قلّل التكبير لتحسين الطباعة. | Below 300 DPI. Use a higher resolution source or reduce zoom for a sharper print. |
| photos.projectName | اسم المشروع | Project name |
| photos.save.note | الصورة والقصّ يُحفظان تلقائياً في المشاريع، وأيضاً عند الخروج. | Your photo and framing save automatically in Projects, including when you leave. |
| photos.save.saved | محفوظ في المشاريع | Saved in Projects |
| photos.preview.title | معاينة ورقة الطباعة | Print sheet preview |
| photos.preview.a11y | عشر صور بصفين أعلى ورقة A4 | Ten portraits in two rows at the top of A4 |
| photos.guide.title | للحفاظ على القياس الحقيقي | Keep the exact print size |
| photos.guide.body | استخدم ورق صور A4، واطبع بالحجم الفعلي 100% من وجه واحد. أوقف ملاءمة الصفحة والطباعة بلا حواف التي قد تكبّر المحتوى. بعد أول طبعة، قِس صورة واحدة: العرض ٣ سم والارتفاع ٤ سم. | Use A4 photo paper, Actual Size / 100%, single-sided. Disable fit-to-page and borderless enlargement. Measure the first print: 30 mm wide and 40 mm high. |
| common.print | طباعة | Print |
| common.unableToComplete | تعذّر إكمال العملية | Unable to complete |

---

## 6. Tests to port (none present in TS by name; check `src/domain/photos/layout.test.ts` for equivalents before duplicating)
| Swift test | Asserts |
|---|---|
| testImportStillWorksWhenVisionIsUnavailable | 90×120 white PNG → `prepare` succeeds; image pixel size = source pixel size; placement identity (no face). |
| testUnreadablePhotoReturnsAnError | `prepare("bad image" bytes)` throws. |
| testTenPhotosHaveExactDimensionsTwoRowsAndSafeTopMargin | 10 rects; each 30×40 mm (±1e-6); minY 10 mm for i<5 else 53 mm; inside A4; no overlaps; min minX 15 mm; max maxX 195 mm. |
| testCropNeverStretchesOrLeavesUncoveredEdgesEvenWithInvalidInput | sizes 1200×1600, 2200×800, 500×2000 × placements (4, 1.5, −1.5) and (NaN, +∞, −∞): draw rect (inset −1e-6) contains photoRect; draw aspect = image aspect (±1e-6). |
| testFacePlacementCentersFaceWithoutCuttingImageEdges | 2000×2000, face (0.25,0.25,0.2,0.3) → `draw.minX + face.midX*draw.w == photoRect.midX` and `draw.minY + face.midY*draw.h == photoRect.h*0.42` (±1e-6). |
| testRealPDFHasOneA4PageAndRasterMatchesAllTenPositions | 600×800 red image, identity → PDF 1 page, media box 210×297 mm (±0.001 pt); `renderSheet` preview is portrait; rasterized PDF (scale 4) and preview: at each rect centre pixel = (255,0,0), 1 pt outside left/right = white; border pixel at `minX + bw/2` red channel < 40; point (100 mm, 150 mm) white. |
| testPersonalPhotoRoundTripDuplicateAndImagePruning | save project with photo (scale 1.4, offsetX 0.1), duplicate → 2 projects, first keeps the photo; delete original → image still present; delete the copy → image pruned. (Storage behaviour; ported area, test missing.) |

---

## 7. Open questions
1. iOS Safari has no `FaceDetector`; do we bundle a face model (new dependency, ~0.2–3 MB) or accept manual framing on iPhone?
   Without it, `photos.framing.manual` shows for every import on iOS.
2. Spec card is leading-aligned while every other card is trailing-aligned in Swift; keep or unify?
3. The preview task re-renders the whole sheet on every placement change with no debounce; the web port should debounce
   (proposed 100 ms) — confirm acceptable.
4. Replacing the portrait leaves the old image file until storage pruning; same as Swift — confirm.
