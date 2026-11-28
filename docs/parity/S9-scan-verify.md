# S9 — Scan quality, enhancement, frame detection, match verification, auto-calibration wizard

Swift sources: `Services/ScanAnalysisService.swift` (SAS), `Services/ServiceProtocols.swift:52-99` (report model),
`Views/Components/ImageEnhancementSheet.swift` (IES), `Services/VerificationService.swift` (VS),
`Views/Preview/MatchVerificationView.swift` (MVV + `MatchVerificationViewModel` MVM), `Services/CalibrationSolver.swift`
(CS, image parts), `Views/Settings/CalibrationWizardView.swift` (CWV + `CalibrationWizardViewModel` CWM),
preflight hook `Services/PrintPreflightService.swift:26-36,200-215`.

Ported already: pure maths `src/domain/verification/verificationMath.ts` (`measure`, `propose`, `safetyAssessment`,
`mergedOverrideValues`, `proposalDeltas`, `CONFIDENCE_THRESHOLD 0.55`, limits 2 mm / 0.01), `src/domain/calibration/solver.ts`
(`solve`, `validatedOverride`, `SolveError`), test sheet `src/domain/calibration/sheet.ts` + `exportCalibrationSheetPdf`,
preflight rule `image-quality` (needs `ImageFacts.lowGrade`, currently always false in `src/features/preview/imageFacts.ts`),
manual ruler calibration screen `src/features/calibration/CalibrationScreen.tsx`, printer state
`setPrinterCalibration` (`src/domain/models/printerState.ts`).
NOT ported: luma analysis + grading, enhancement filter, frame detection on pixels, the three screens/view models.

---

## 1. Screens and navigation

### 1.1 ImageEnhancementSheet (IES) — from ImageAdjustmentView "Enhance" (S3 §1.10)
Full sheet, padding 20. Top to bottom:
1. Header `enhance.title` / `enhance.subtitle`.
2. Image box (corner 24): while processing → spinner (×1.2) + `enhance.processing`; else the enhanced image (or the original
   while `showOriginal`), scaled-to-fill, height 320, clipped. Tap toggles original/enhanced. A11y
   `enhance.a11y.original|enhanced`.
3. Quality summary (only after processing and if a report exists): chip `"{enhance.grade}: {grade text}"` (A ممتازة,
   B جيدة, C مقبولة, D ضعيفة); chip `"{enhance.sharpness} {round(sharpness*100)}%"`; one lightbulb row per suggestion id
   (`sharpen`, `exposure`) with `enhance.suggest.*`.
4. Buttons: [Discard (outline) → dismiss] [Keep Enhanced (filled, checkmark) → `onKeep(enhanced)` then dismiss; disabled while
   processing or when enhancement failed].
Behaviour: on appear runs the pipeline once (off-main): `enhanced = enhancedImage(original)`; if nil → no report either;
else `report = analyze(original)` (the ORIGINAL is graded, not the enhanced image). Nothing is written until Keep.
Failure state: processing ends, image box empty, Keep disabled (no message).

### 1.2 MatchVerificationView (MVV) — from Preview "Verify match" (S4)
Inline title `verify.title`, confirmation toolbar button `common.done` (dismiss). Scroll, trailing aligned. Top to bottom:
1. Capture card: header `verify.capture.title` (doc.viewfinder); footnote `verify.capture.body`; two photo pickers in RTL
   order (front first = right): tile 64×88 with the picked image (accent stroke) or a placeholder icon (doc.badge.plus /
   doc.on.doc), label `editor.side.front|back`, a11y `verify.pick.front|back`. Import error caption (warning) when
   `importError`. Primary capsule button (height 54): spinner + `verify.running` while running, else scale icon +
   `verify.run`; background accent when both sides picked else grey 45 %; disabled unless both picked and not running;
   a11y hint `verify.run.hint`.
2. Report card (elevated) when `report`: header `verify.report.title`; 4 rows (value monospaced, unit trailing):
   `verify.row.driftX` = `"%+.2f"` residualOffsetXMM + `unit.mm`; `verify.row.driftY` likewise Y;
   `verify.row.scaleX` = `"%+.2f%%"` of `(residualScaleX−1)·100`; `verify.row.scaleY`. Confidence row `"%.0f%%"` +
   `verify.confidence` with a progress bar (success colour if ≥ 0.55 else warning). Proposal block: gate badge
   (`verify.gate.safe` success / `verify.gate.confirm` warning) + caption `verify.proposal.title`; rows `verify.new.x`
   `"%+.2f"` mm, `verify.new.y`, `verify.new.scaleX` `"%.4f"`, `verify.new.scaleY`. Button `verify.apply` (wand) only while
   not yet applied.
3. Failure card when `failureMessage`: title `verify.failed.title`, message (warning), triangle.
4. Applied card when `appliedValues`: title `verify.applied.title`, body `verify.applied.body`, success seal.
5. Manual path card (always): `verify.manual.title` / `verify.manual.body`, ruler icon, a11y hint `verify.manual.hint` →
   sheet with the manual calibration screen for `profile` (web: `CalibrationScreen` for the active saved printer).
Confirmation alert (when `needsExplicitConfirmation`): title `verify.confirm.title`; destructive `verify.confirm.apply` →
`persistConfirmedCorrection()`; cancel `common.cancel`; message `verify.confirm.body{dx, dy}`.

### 1.3 CalibrationWizardView (CWV)
Inline title `wizard.title`, toolbar `common.done`. Content: step indicator, the current step card, manual path card.
- Step indicator: 4 pills (done → checkmark; current/upcoming → number `step+1`) + short names `wizard.step.short.*`;
  progress bar `(step+1)/4`; a11y `wizard.step.a11y{n, name}` with `wizard.step.*`.
- Step 1 pickPrinter: header `wizard.s1.title`; profile title + subtitle (`printer.<id>.title|subtitle`, existing keys);
  if a measured override exists: `wizard.s1.override{x, y}` (success); caption `wizard.s1.changeHint`; filled
  `wizard.s1.next` → step 2.
- Step 2 printSheet: header `wizard.s2.title`; numbered rows 1–3 `wizard.s2.i1..i3`; inline error `sheetGenerationError`
  (warning, a11y `wizard.s2.errorA11y`); filled `wizard.s2.create` → build test sheet PDF and open share sheet; outline
  `wizard.s2.next` → step 3.
- Step 3 scan: header `wizard.s3.title`; footnote `wizard.s3.body`; capsule photo picker (spinner + `wizard.s3.analyzing`
  while solving, else `wizard.s3.choose`; a11y `wizard.s3.chooseA11y`; disabled while solving); caption `wizard.s3.caption`;
  preview of the scanned image (max height 180, a11y `wizard.s3.previewA11y`).
- Step 4 result: header `wizard.s4.title`.
  - Accepted & not saved: rows `wizard.r.width` `"{trim} mm"`, `wizard.r.height`, `wizard.r.scaleX` `"%.4f"`,
    `wizard.r.scaleY`, success icon; confidence `"%.0f%%"` + `verify.confidence` + progress; filled `wizard.r.save`.
  - Saved: `wizard.saved.title`; `"X {trim} · Y {trim} مم · SX %.4f · SY %.4f"`; caption `wizard.saved.body`; seal icon.
  - Under accepted/saved: outline `wizard.r.rescan` → `resetScan()`.
  - Rejected: title `wizard.failed.title`; Arabic-only message (`wizard.fail.frameNotFound` / `wizard.fail.outOfRange{detail}`);
    filled `wizard.r.retry` → `resetScan()`.
- Manual card: `wizard.manual.title` / `wizard.manual.body`, a11y hint `verify.manual.hint` → manual calibration sheet.
`trim(v)`: `r = round(v*100)/100`; integer text when whole, else `"%.2f"`.
Entry point: NONE in the current Swift app (no caller of `CalibrationWizardView(...)`). See §7 Q1.

### 1.4 Preflight quality warning (no screen) — see §4.3.

---

## 2. User flows

### F1 Enhance an image (IES) — S3 F6 step 3.

### F2 Verify match (MVV/MVM)
1. Pick front photo → bytes → S3 decode; failure → `importError = verify.err.import{side}` (side `الوجه|الظهر` /
   `front|back`), picker reset; success → `importError = nil`, set image.
2. Same for back.
3. Run (enabled only with both): `isRunning = true`; clear report, failure, applied, confirmation; call
   `verify(front, back, bindingEdge: DEFAULT (longEdge), activeCalibration: profile defaults + stored override)` (§4.2).
4. Success → `report`. `VerificationMathError` → `failureMessage = message(error)` (§5 `verify.err.*`); other error →
   `verify.err.unexpected`. Haptic success/error. `isRunning = false`.
5. Apply (button visible while not applied): gate `applyDirectly` → persist; `needsExplicitConfirmation(reasons)` → raise the
   alert (nothing written yet).
6. Persist (direct or alert's destructive button): store `report.mergedValues` (x, y, scaleX, scaleY) as the profile's
   override; `appliedValues = values`; success haptic. Web: `setPrinterCalibration(state, activePrinterId, {xMM, yMM, scaleX,
   scaleY})` via the printer store.
Edge: run is synchronous on the main actor in Swift (UI blocks); web must run detection in a worker and keep `isRunning`.

### F3 Auto-calibration wizard (CWV/CWM)
1. Step 1 → Next. 2. Step 2: Create & share → `sheetGenerationError = nil`; build sheet with profile settings
   (`applyPrinterProfile(default, profile)`) and printer name = profile title; success → share sheet; failure →
   `wizard.err.sheet` + error haptic. Next → step 3.
3. Step 3: pick photo → decode; failure → `reportImportFailure()` (failure = frameNotFound, step = result); success →
   `processScan(image)`:
   a. `isSolving = true`; `scannedImage = image`; clear solution/failure/saved.
   b. `solution = solve(image)`: detect frame (§4.1, maxSide **640**) → none → `frameNotFound`; else `solve({frameRectPx,
      pageWidthPx: image px width, pageHeightPx: image px height})` (ported; offsets always 0).
   c. Gate with `validatedOverride`: confidence < 0.55 → `frameNotFound`; scale outside 0.97…1.03 →
      `outOfRange("Scale %.4f/%.4f outside 0.97–1.03")`; offsets outside ±15 → `outOfRange("Offset %.2f/%.2f mm outside ±15")`.
      Accepted → `solution`; rejected → `failure`.
   d. `step = result`; `isSolving = false`.
4. Save: guard solution and not saved; re-validate; store override `{x: 0, y: 0, scaleX, scaleY}`; `savedValues`; success
   haptic; returns true (false when nothing saved).
5. Re-scan / Retry → `resetScan()`: clear image/solution/failure/saved, step = scan.

---

## 3. State and actions

### 3.1 MatchVerificationViewModel
| Property | Default | Rule |
|---|---|---|
| `profile` | init | active printer profile at push time |
| `frontImage?`, `backImage?` | nil | `set(image, side)` clears `importError` |
| `report?` | nil | |
| `failureMessage?` | nil | |
| `appliedValues?` | nil | |
| `isRunning` | false | |
| `importError?` | nil | |
| `needsExplicitConfirmation` | false | alert binding |
Actions: `set`, `reportImportFailure(side)`, `runVerification()`, `applyProposal()` (guard report && not applied),
`persistConfirmedCorrection()` (guard report), `confirmationPromptText(arabic)` (dx/dy = `proposalDeltas` offsets `"%+.2f"`),
`message(error, arabic)`. Injectable verifier (tests use a canned one).

### 3.2 CalibrationWizardViewModel
| Property | Default | Rule |
|---|---|---|
| `step` | pickPrinter | 0…3 |
| `scannedImage?`, `solution?`, `failure?`, `savedValues?` | nil | |
| `isSolving` | false | |
| `sheetGenerationError?` | nil | |
Actions: `currentOverride()`, `makeTestSheet()`, `beginSheetGeneration()`, `processScan`, `saveSolutionAsOverride()`,
`resetScan()`, `reportImportFailure()`, `reportSheetGenerationFailure()`.
`Failure` = `frameNotFound | outOfRange(detail)`.

### 3.3 Report model (ServiceProtocols.swift:56-95)
`ScanQualityGrade` a < b < c < d (a best). `ScanQualityReport {sharpnessScore, exposureScore, edgeCoverage, overallGrade}`;
`warrantsPreflightWarning = grade >= c`; `suggestionIDs`: `sharpness < 0.45` → "sharpen"; `exposure < 0.45 || exposure > 0.95`
→ "exposure".

---

## 4. Algorithms not yet ported

### 4.1 Pixel decoding + reference-frame detection (CS:152-233) — pure pixels, no Vision
Input: image (upright pixels), `maxSide` (640 wizard, 1600 verification; tests use 1200/2400/4800). Output: frame rect in
ORIGINAL pixel coordinates, or null.
1. Grayscale buffer: `scale = longest > maxSide ? maxSide/longest : 1`; `tw = max(1, round(w*scale))`,
   `th = max(1, round(h*scale))`; draw into an 8-bit DeviceGray context of `tw × th`, interpolation "medium"; buffer row 0 = top.
   Browser: draw to an OffscreenCanvas `tw × th` (`imageSmoothingQuality = 'medium'`), `getImageData`, luma
   `round(0.299R + 0.587G + 0.114B)`. For deterministic results across browsers prefer an explicit area-average (box) downscale
   implemented in JS over canvas smoothing (§7 Q4).
2. Darkness profiles: for every pixel with value `< 96`: `rowDark[y] += 1`, `colDark[x] += 1`.
3. Thresholds: `rowThreshold = max(12, Int(tw * 0.35))`, `colThreshold = max(12, Int(th * 0.35))` (Int = truncation).
4. Strong runs: maximal index ranges where `profile[i] >= threshold` (a run still open at the end closes at the last index).
5. Require row runs and column runs to exist and `bottomRun.end − topRun.start > 30` and `rightRun.end − leftRun.start > 30`
   (in downscaled pixels); else null.
6. Frame (downscaled) = from FIRST run start to LAST run end on each axis (covers a hollow frame = 2 runs, or a filled block).
7. Map back: `sx = w / tw`, `sy = h / th`; rect `(left.start*sx, top.start*sy, (right.end − left.start + 1)*sx,
   (bottom.end − top.start + 1)*sy)`.
Used by: wizard `solve(image)`; verification `detectFrameMM`: `pxPerMMX = imageW / 210`, `pxPerMMY = imageH / 297` (the full
photo is treated as an A4 page ruler); `frameMM = framePx / pxPerMM` per axis.

### 4.2 Verification service (VS:54-97)
1. Both images must decode to pixels else `missingFrame`.
2. `frontMM = detectFrameMM(front, 1600)`, `backMM = detectFrameMM(back, 1600)`; null → `missingFrame`.
3. `measure({frontFrameMM, backFrameMM, bindingEdge, detectorConfidence: 1.0})` (ported; page A4, nominal 100 × 150).
4. `active` = injected or `applyPrinterProfile(defaultSettings, selectedProfile).duplexCalibration` (profile + override).
5. `proposal = propose(active, measurement)`; report = `{measurement, proposal, safetyGate: safetyAssessment(proposal),
   mergedValues: mergedOverrideValues(proposal), pageSizeMM: 210×297}`.
Web: run 4.1 in a worker (images up to 24 MP); pass `maxSide` explicitly for tests.

### 4.3 Scan quality analysis (SAS:20-198) — CoreGraphics only
Input: image. Output: `ScanQualityReport`.
1. Orientation-normalise (draw upright), then luma grid exactly as §4.1 step 1 with `maxSide = 320`.
2. `mean = Σv / n / 255` (empty → 0.5).
3. Sharpness (despite the doc comment, NO Laplacian is applied — it is the global luma variance):
   `meanValue = Σv / n`; `rm = round(meanValue)` (half away from zero); `variance = Σ(v − rm)² / n`;
   `sharpness = min(1, variance / 900)` (empty → 0).
4. Exposure: `mean ∈ [0.35, 0.72]` → 1; `mean < 0.35` → `max(0, mean/0.35)`; else `max(0, 1 − (mean − 0.72) / 0.28)`.
5. Edge coverage: if `tw ≤ 8 || th ≤ 8` → 0. For `y = 1, 4, 7, … < th`, `x = 1, 4, 7, … < tw`: `c = v[y,x]`;
   transition if `|c − v[y,x−1]| > 24 || |c − v[y−1,x]| > 24`; `edges = min(1, (transitions / samples) * 4)`.
6. `combined = 0.62·sharpness + 0.26·exposure + 0.12·edges`; grade: `< 0.18` d, `< 0.34` c, `< 0.55` b, else a.
7. Report values rounded to 3 decimals (`round(x*1000)/1000`).
Threading: never on the UI thread (Swift dispatches to a queue). Web: worker.
Preflight hook (PrintPreflightService:28-36): for each active card side, analyse the image store THUMBNAIL with max pixel size
320, `lowGrade = report.warrantsPreflightWarning`; cache per file name (stored images are immutable; cap 400 entries); missing
thumbnail → false. Web: compute in `buildImageFacts` (`src/features/preview/imageFacts.ts`) and cache per file name (memory
or a small IndexedDB table).

### 4.4 Enhancement filter (SAS:39-58) — Apple CoreImage
Pipeline on the orientation-normalised image:
1. `CIColorControls`: saturation **1.06**, contrast **1.14**, brightness 0.
   What CI computes: `luma = dot(rgb, (0.2125, 0.7154, 0.0721))`; `rgb₁ = luma + 1.06·(rgb − luma)`; `rgb₂ = (rgb₁ − 0.5)·1.14 + 0.5`;
   in CoreImage's working colour space (linear-light sRGB by default), clamped on output.
2. `CIUnsharpMask`: intensity **0.32**, radius **2.0**: `out = in + 0.32·(in − GaussianBlur_σ=2(in))`.
3. Render full size to a new image.
Browser equivalent (one line): canvas `getImageData` in a worker — linearise sRGB, apply step 1 per pixel, separable Gaussian
blur σ = 2 (kernel radius 6, edge clamp) for step 2, re-encode to sRGB, clamp to 0…255. Output differs slightly from CI
(exact CI kernels are private); the test thresholds below are loose enough.

---

## 5. Strings
Reuse: `common.done`, `common.cancel`, `common.ok`, `unit.mm`, `editor.side.front|back`, `printer.<id>.title|subtitle`.

| key | ar | en |
|---|---|---|
| enhance.title | تحسين الصورة | Enhance Image |
| enhance.subtitle | قارن الأصل مع المحسّن قبل الحفظ. لا شيء يُستبدل دون موافقتك. | Compare original with enhanced before saving. Nothing replaces your image without your approval. |
| enhance.processing | جارٍ التحليل والتحسين… | Analysing and enhancing… |
| enhance.a11y.original | الصورة الأصلية — انقر للتبديل | Original image — tap to switch |
| enhance.a11y.enhanced | الصورة المحسّنة — انقر للتبديل | Enhanced image — tap to switch |
| enhance.grade | درجة الجودة | Quality grade |
| enhance.grade.a | ممتازة | Excellent |
| enhance.grade.b | جيدة | Good |
| enhance.grade.c | مقبولة | Acceptable |
| enhance.grade.d | ضعيفة | Poor |
| enhance.sharpness | الحدة | Sharpness |
| enhance.suggest.sharpen | الصورة ناعمة قليلاً — التحسين أضاف حدة خفيفة. | The image is slightly soft — a light sharpen was applied. |
| enhance.suggest.exposure | الإضاءة خارج النطاق المثالي — جرّب إعادة التصوير بإضاءة متساوية. | Exposure is outside the ideal range — consider re-shooting with even lighting. |
| enhance.discard | تجاهل | Discard |
| enhance.keep | احتفظ بالمحسّنة | Keep Enhanced |
| verify.title | تحقق من المطابقة | Verify Match |
| verify.capture.title | امسح وجهي ورقة الاختبار | Scan both printed sides |
| verify.capture.body | اطبع ورقة الاختبار، ثم صوّر الوجه والظهر كلٌّ على حدة من الأعلى على سطح مستوٍ، واختر الصورتين هنا. | Print the test sheet, photograph the front and back from above on a flat surface, then pick both photos here. |
| verify.pick.front | اختيار صورة الوجه المطبوع | Choose printed front photo |
| verify.pick.back | اختيار صورة الظهر المطبوع | Choose printed back photo |
| verify.running | جارٍ قياس الانحراف… | Measuring deviation… |
| verify.run | قياس الانحراف واستخراج التصحيح | Measure & derive correction |
| verify.run.hint | يقارن الوجه بالظهر ويستخرج تصحيح الدوبلكس | Compares front and back and derives the duplex correction |
| verify.report.title | تقرير المطابقة المقاس | Measured match report |
| verify.row.driftX | انزياح أفقي للظهر | Back horizontal drift |
| verify.row.driftY | انزياح عمودي للظهر | Back vertical drift |
| verify.row.scaleX | تمدد أفقي مقاس | Measured horizontal scale |
| verify.row.scaleY | تمدد عمودي مقاس | Measured vertical scale |
| verify.confidence | درجة الثقة | Confidence |
| verify.confidence.a11y | درجة الثقة {percent} بالمئة | Confidence {percent} percent |
| verify.proposal.title | التصحيح المقترح (مدموج مع الحالي) | Proposed correction (merged with current) |
| verify.new.x | إزاحة X الجديدة | New X offset |
| verify.new.y | إزاحة Y الجديدة | New Y offset |
| verify.new.scaleX | مقياس X الجديد | New X scale |
| verify.new.scaleY | مقياس Y الجديد | New Y scale |
| verify.gate.safe | داخل حدود الأمان | Within safety limits |
| verify.gate.confirm | يتطلب تأكيداً صريحاً | Requires explicit confirmation |
| verify.apply | تطبيق التصحيح المقترح | Apply proposed correction |
| verify.applied.title | تم تطبيق التصحيح المقيس | Measured correction applied |
| verify.applied.body | حُفظ كـ Override لهذه الطابعة وسيُطبق على كل طباعة قادمة. أعد طباعة الورقة وشغّل التحقق مجدداً للتأكد من انغلاق الحلقة. | Saved as this printer's override and applies to every upcoming print. Reprint and verify again to close the loop. |
| verify.failed.title | تعذّر إنتاج اقتراح | No proposal produced |
| verify.manual.title | المسار اليدوي بالمسطرة يبقى متاحاً دائماً | The manual ruler path stays available |
| verify.manual.body | معايرة الدوبلكس اليدوية لهذه الطابعة. | Manual duplex calibration for this printer. |
| verify.manual.hint | يفتح شاشة المعايرة اليدوية | Opens the manual calibration screen |
| verify.confirm.title | تصحيح يتجاوز حدود الأمان | Correction exceeds safety limits |
| verify.confirm.apply | تأكيد التطبيق | Apply anyway |
| verify.confirm.body | التغيير المطلوب يتجاوز حدود الأمان (\|Δoffset\| ≤ 2 مم، \|Δscale\| ≤ 0.01): ΔX {dx} مم · ΔY {dy} مم. تأكد أن المسح سليم وأن الطباعة تمت بنسبة 100% قبل المتابعة. | The requested change exceeds the safety limits (\|Δoffset\| ≤ 2 mm, \|Δscale\| ≤ 0.01): ΔX {dx} mm · ΔY {dy} mm. Make sure the scan is sound and the sheet was printed at 100%. |
| verify.err.import | تعذّر قراءة الصورة المختارة ({side}). أعد اختيارها. | Couldn't read the selected {side} photo. Pick it again. |
| verify.side.front | الوجه | front |
| verify.side.back | الظهر | back |
| verify.err.unexpected | حدث خطأ غير متوقع أثناء التحليل. | An unexpected analysis error occurred. |
| verify.err.missingFrame | لم يُعثر على إطار المرجع 100 × 150 مم في إحدى الصورتين. أعد التصوير بإضاءة جيدة وبزاوية مباشرة بحيث يظهر الإطار كاملاً، أو استخدم المسار اليدوي. | The 100 × 150 mm reference frame wasn't found in one of the photos. Re-shoot flat and well-lit so the frame is fully visible, or use the manual path. |
| verify.err.lowConfidence | ثقة القياس منخفضة ({percent}%) — لا يُنتج أي اقتراح خلطاً بين ضجيج المسح وانحراف حقيقي. أعد التصوير بظروف أفضل أو استخدم المسار اليدوي. | Measurement confidence is low ({percent}%) — no proposal is produced rather than risk mistaking scan noise for real drift. Re-shoot under better conditions or use the manual path. |
| verify.err.implausible | هندسة الإطار المكتشف غير منطقية ({detail}). تأكد أن الصورة لورقة كاملة مطبوعة بنسبة 100% على A4 دون قصّ أو Fit to Page، أو استخدم المسار اليدوي. | The detected frame geometry is implausible ({detail}). Make sure each photo shows a full A4 page printed at 100%, uncropped, or use the manual path. |
| wizard.title | المعايرة الآلية | Auto Calibration |
| wizard.step.a11y | الخطوة {n} من 4: {name} | Step {n} of 4: {name} |
| wizard.step.pickPrinter | اختيار الطابعة | Pick printer |
| wizard.step.printSheet | طباعة الورقة | Print sheet |
| wizard.step.scan | مسح الورقة | Scan sheet |
| wizard.step.result | النتيجة والحفظ | Result & save |
| wizard.step.short.pickPrinter | الطابعة | Printer |
| wizard.step.short.printSheet | الطباعة | Print |
| wizard.step.short.scan | المسح | Scan |
| wizard.step.short.result | النتيجة | Result |
| wizard.s1.title | ١ · اختر الطابعة | 1 · Pick your printer |
| wizard.s1.override | توجد معايرة مقيسة محفوظة لهذه الطابعة: X {x} · Y {y} مم | A measured override exists: X {x} · Y {y} mm |
| wizard.s1.changeHint | لتغيير الطابعة استخدم شاشة «نوع الطابعة» في الإعدادات، ثم عد إلى هنا. | Change the printer from “Printer Type” in Settings, then come back here. |
| wizard.s1.next | التالي: طباعة ورقة الاختبار | Next: print the test sheet |
| wizard.s2.title | ٢ · اطبع ورقة الاختبار | 2 · Print the test sheet |
| wizard.s2.i1 | شارك ملف PDF مع طابعتك عبر AirPrint أو تطبيق الشركة. | Share the PDF with your printer via AirPrint or the vendor app. |
| wizard.s2.i2 | اطبع الصفحة الأولى فقط بنسبة 100% — Actual Size — دون Fit to Page. | Print only the first page at 100% — Actual Size — never Fit to Page. |
| wizard.s2.i3 | تأكد من ظهور الإطار المتصل كاملاً على الورقة. | Make sure the solid reference frame is fully visible on the paper. |
| wizard.s2.errorA11y | خطأ في إنشاء ورقة الاختبار | Test sheet generation error |
| wizard.s2.create | إنشاء ورقة الاختبار ومشاركتها | Create & share test sheet |
| wizard.s2.next | طبعت الورقة — التالي: المسح | Printed — next: scan |
| wizard.err.sheet | تعذّر إنشاء ملف ورقة الاختبار. تحقق من المساحة المتاحة وأعد المحاولة. | Couldn't generate the test sheet PDF. Check available storage and try again. |
| wizard.s3.title | ٣ · امسح الورقة المطبوعة | 3 · Scan the printed sheet |
| wizard.s3.body | صوّر الورقة أو اختر صورتها من الاستوديو. ضعها على سطح مستوٍ بإضاءة جيدة والتقط الصفحة كاملة من الأعلى. | Photograph the sheet or pick it from your library. Lay it flat, light it well, and capture the whole page from above. |
| wizard.s3.analyzing | جارٍ تحليل الصورة… | Analyzing… |
| wizard.s3.choose | اختيار صورة الورقة | Choose sheet photo |
| wizard.s3.chooseA11y | اختيار صورة ورقة الاختبار | Choose test sheet photo |
| wizard.s3.caption | سيقرأ المحلل إطار 100 × 150 مم آلياً ويحسب تصحيح سحب الورق. إن تعذر العثور على الإطار ستُعرض رسالة واضحة ويبقى المسار اليدوي متاحاً. | The solver reads the 100 × 150 mm frame automatically and derives the feed correction. If the frame can't be found you'll get an explicit message and the manual path remains available. |
| wizard.s3.previewA11y | معاينة صورة الورقة الممسوحة | Scanned sheet preview |
| wizard.s4.title | ٤ · النتيجة | 4 · Result |
| wizard.r.width | العرض المقاس | Measured width |
| wizard.r.height | الارتفاع المقاس | Measured height |
| wizard.r.scaleX | تصحيح المقياس X | Scale correction X |
| wizard.r.scaleY | تصحيح المقياس Y | Scale correction Y |
| wizard.r.save | حفظ كـ Override لهذه الطابعة | Save as override for this printer |
| wizard.r.rescan | إعادة مسح الورقة | Re-scan the sheet |
| wizard.r.retry | إعادة المحاولة بصورة أخرى | Retry with another photo |
| wizard.saved.title | تم حفظ المعايرة المقيسة | Measured calibration saved |
| wizard.saved.values | X {x} · Y {y} مم · SX {sx} · SY {sy} | TODO-en |
| wizard.saved.body | ستُطبق تلقائياً على كل طباعة قادمة لهذه الطابعة. أعد طباعة الورقة للتأكد. | Applied to every future print for this printer. Reprint the sheet to confirm. |
| wizard.failed.title | تعذّر الحل الآلي | Automatic solving failed |
| wizard.fail.frameNotFound | لم يتم العثور على إطار المرجع 100 × 150 مم في الصورة. أعد التصوير بإضاءة جيدة وبزاوية مباشرة بحيث يظهر الإطار كاملاً، أو استخدم المسار اليدوي. | TODO-en |
| wizard.fail.outOfRange | القياس خارج نطاق التصحيح المسموح ({detail}). تأكد أن الطباعة تمت بنسبة 100% دون Fit to Page وأن الورق A4، ثم أعد المحاولة أو استخدم المسار اليدوي. | TODO-en |
| wizard.manual.title | المسار اليدوي البديل | Manual fallback |
| wizard.manual.body | قِس بالمسطرة وأدخل القيم يدوياً في معايرة الدوبلكس. | Measure with a ruler and enter values in duplex calibration. |
Image-quality preflight texts already exist (`preflight.imageQuality.*`).

---

## 6. Tests to port (all missing in TS by name)
Synthetic fixtures to port first (canvas/ImageData helpers in tests):
- `SyntheticSheet.render(pxPerMM, driftX=1, driftY=1, withFrame=true)`: page `round(210·p) × round(297·p)` white; frame
  `w = 100·driftX·p`, `h = 150·driftY·p`, centred; 4 black filled strips of thickness 3 px inside the rect (hollow frame).
  `frameRect` = that rect.
- `DriftedSheet.render(pxPerMM, scaleX, scaleY, offsetXMM, offsetYMM, withFrame)`: same page; frame centre = page centre +
  offset·p; size `100·scaleX·p × 150·scaleY·p`; stroke `max(3, 0.5·p)`.
- Scan fixtures: `sharpSyntheticImage(900×560)`: white; black bars 2.5 px wide every 6 px from y 40 to h−40; horizontal bars
  3 px every 9 px from x 30 to w−30; blocks 20×60 every 48 px at mid height. `gaussianBlurred(image, radius)` = Gaussian blur
  σ = radius (CI semantics), extent cropped to the original.

| Swift test | Asserts |
|---|---|
| testSharpImageScoresMeaningfullyHigherThanBlurredOne | sharp vs blur r 5: sharpness sharp > blurred and gap > 0.05; if sharp grade ≥ b then blurred grade < a. |
| testGradesSpanProtectedScaleAndWarningThreshold | sharp grade ≤ blurred(r 12) grade; `b < c`; poor `warrantsPreflightWarning == grade >= c`. |
| testExposureFallsForOverexposedWhiteSheet | 400×300 white → exposure < 0.9 and suggestions contain "exposure". |
| testAnalysisNeverRunsOnMainThread | analysis completes, sharpness ≥ 0 (web: runs in worker without deadlock). |
| testEnhancementPreservesContrastAndCardColor | enhanced sharp image sharpness ≥ 0.8 × original; enhanced solid red: R > 200, G < 60, B < 60 (sampled after downscale to 1×1). |
| testLowQualityImagesProduceWarningWithoutBlockingExport | analyser stub always grade d → preflight `canExport` true, blocking ids ⊆ {no-images, layout-empty, registration-drift}, warnings contain `image-quality`. |
| testGoodQualityImagesDoNotTriggerQualityWarning | stub grade a → no `image-quality`, `canExport`. |
| testTwelveMegapixelAnalysisCompletesUnder700Milliseconds | 4000×3000 striped image analysis < 700 ms (benchmark; browser-mode or manual). |
| testBlankPageThrowsFrameNotFound | blank sheet (p 4) → `solve(image)` throws frameNotFound. |
| testFullPipelineFindsFrameAndRecoversDriftDirection | driftX 1.03 (p 4): `scaleX < 1`, `scaleY = 1 ± 0.02`, measured width 103 ± 3 mm (640 cap). |
| testDetectedFrameMatchesDrawnGeometryWithinOnePercent | driftX 1.02 (p 4): detected w, h, midX, midY within 1 % of drawn. |
| testWizardAcceptsCleanSheetAndSavesOverride | clean sheet: step result, no failure, scaleX 1 ± 0.02; save → true; stored scale/offset equal solution (±1e-4). |
| testWizardRefusesBlankSheetWithExplicitFailure | blank: step result, solution nil, failure frameNotFound, save false, nothing stored. |
| testWizardRefusesOutOfRangeDriftInsteadOfSilentSave | driftX 1.06: solution nil, failure outOfRange with detail containing "scale" (case-insensitive), save false, nothing stored. |
| testServiceRecoversKnownDriftFromSyntheticSheets | p 12, back scaleX 1.005, scaleY 1814/1800, offset (4/12, −5/12) mm, maxSide 2400, identity calibration: residual X/Y within 0.12 mm, scales within 0.003, confidence ≥ 0.55. |
| testServiceThrowsMissingFrameOnBlankPage | blank pages (p 4), maxSide 1200 → missingFrame. |
| testClosedLoopReducesKnownVerticalDriftByAtLeastEightyPercent | p 16, maxSide 4800: round 1 back scaleY 1.005 offsetY 0.4 → residualY 0.4 ± 0.09 (> 0.2), gate applyDirectly, merged y −0.4 ± 0.09; round 2 with corrected calibration (`newScaleY = corrected.scaleY·1.005`, centre shift `corrected.offsetY·1.005 + 0.4`) → |residualY| reduced ≥ 80 % and scale error smaller. |
| testViewModelSurfacesLowConfidenceRefusalWithoutProposal | canned lowConfidence(0.3) → report nil, failure contains "لا يُنتج أي اقتراح", applied nil. |
| testViewModelAppliesInWindowCorrectionInOneTap | canned report rX −0.5 → gate applyDirectly; apply → stored x == merged x (±1e-4), applied set. |
| testViewModelBlocksBeyondLimitCorrectionBehindExplicitConfirmation | rX −3.0 → gate needsExplicitConfirmation(["offset>2mm"]); apply → flag raised, nothing stored; persist → stored, applied set. |

---

## 7. Open questions
1. The wizard has no entry point in the Swift app. Add one (e.g. printers screen / calibration screen) or skip the wizard in
   the PWA?
2. The wizard saves `{x: 0, y: 0, scaleX, scaleY}` — overwriting any previously measured X/Y offsets with 0. Intended?
   Recommend merging: keep existing offsets, replace scales.
3. Verification always uses the DEFAULT binding edge (long edge), not the project's or printer's. Intended?
4. Frame detection thresholds (< 96, 35 %) depend on the downscale filter; canvas smoothing differs per browser. Use a JS
   box-filter downscale for determinism? (recommended)
5. "Sharpness" is plain luma variance, not a Laplacian (doc comment is wrong). Port as implemented (tests depend on it)?
6. `suggestionIDs` flags "exposure" when `exposure > 0.95`, i.e. for every perfectly exposed image (score 1.0). Bug?
7. Neither the wizard nor verification records a journal calibration, so the dashboard "last calibrated" only reflects
   onboarding (S10). Record on every saved override?
8. Swift runs verification synchronously on the UI thread; the web must use a worker — confirm progress UI (spinner only).

## 8. Resolved in the web build
1. Wizard entry: "Auto-calibrate from a sheet photo" on the calibration screen → `/printers/:id/wizard`. Verification:
   "Verify match from a scan" on the Preview duplex card → `/project/:id/verify`.
2. The wizard keeps the printer's current X/Y (stored override, else profile defaults) and replaces only the scales (D11).
3. Verification uses the project's `duplexBindingEdge` (D16).
4. Luma grids use our own area-average downscale (`src/domain/scan/luma.ts`, D10); the browser only pre-shrinks to ≥ 4× the
   target so memory stays bounded.
5. Sharpness stays plain luma variance (tests depend on it).
6. The exposure tip fires for `exposureScore < 0.45` only (D16), not for every perfectly exposed image.
7. Wizard and verification saves record `journal.recordCalibration` (D16).
8. Detection and enhancement run in the render worker (`scanOps.ts`), main-thread fallback; UI shows the progress text.
Also: enhancement is capped at 12 MP (memory); "Keep" swaps the side's file and keeps its placement (`replaceImage`).
Measured precision: at the wizard's 640 px cap one grid pixel is ~0.5 % of the frame width (same as Swift).
