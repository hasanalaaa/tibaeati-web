# Parity specs (Swift iOS app → PWA)

Behaviour specs for the remaining slices. Implementation agents follow these instead of reading Swift. Each file has the same
seven sections: screens, flows, state/actions, unported algorithms, strings, tests to port, open questions.
Swift root: `/Users/hasanalaaa/Documents/Tibaeati/Tibaeati`. Swift file:line references are to that tree.

## Files
- `S3-editor.md` — card editor (unified/housing/mixed), mode entry, root tabs, picker card, image adjustment, bulk import + dedupe, autosave rules, press/entrance feedback.
- `S4-preview.md` — final preview, page inspector, duplex overlay, checklist/warnings, AirPrint and temp-export behaviour (with web gaps/diffs against the existing `src/features/preview`).
- `S6-photos.md` — personal photos screen, portrait import (flatten + face framing), crop UI, sheet preview.
- `S7-documents.md` — document studio (passport, licence, A4/A5, custom, PDF), PDF import validation, document scanner, raster preview needs.
- `S8-batch.md` — CSV batch import sheet, project construction, plan-key codec, overlay text layout, QR generation.
- `S9-scan-verify.md` — scan quality grading, enhancement filter, frame detection, match verification, auto-calibration wizard.
- `S10-shell.md` — app root, onboarding, home dashboard, settings, privacy lock, localisation, error surfacing.

## Shared UI components (build once in `src/ui`, used by several slices)
Existing in `src/ui`: Button, Card, ConfirmDialog, Dialog, EmptyState, IconButton, Menu, NumberField, Popover, Screen,
SegmentedControl, SelectField, Sheet, Slider, TextField, Toast, Toggle. Still needed:
| Component | Behaviour | Slices |
|---|---|---|
| `Pressable` feedback | pressed scale/opacity/brightness, spring 0.22/0.82, one haptic per press (`navigator.vibrate` where supported), reduced-motion aware (S3 §3.7) | all |
| `EntranceStagger` | header + indexed cards appear with 0.08 s + i·0.05 s delays (S3 §3.7) | S3 S4 S10 |
| `ScreenHeader` | title + subtitle block (optional chip overlay) | all |
| `SectionHeader` | icon + title row | all |
| `ProgressPill`, `InfoChip` | label:value pill; icon chip | S3 S4 S9 S10 |
| `HeroMetricCard` | title, message, pill + chip | S4 |
| `LoadingCard` | pulsing icon, title, message | S4 |
| `ErrorAlert` | single message alert per screen, title varies, dismiss clears (S10 §1.7) | all |
| `InlineStatusCard` | warning/success tinted card with icon (failure, applied, saved) | S8 S9 |
| `ImageFilePicker` | single/multi image input, max count, decode through the S3 importer (80 MiB, 24 MP), failure count | S3 S6 S7 S8 S9 |
| `CameraCapture` (scanner) | `capture="environment"` input + optional 4-corner perspective crop (S7 §4.2) | S3 S7 |
| `FilePicker` (PDF/CSV) | typed file input with size pre-check | S7 S8 |
| `ImageAdjustEditor` | drag/pinch/slider/nudge, grid & centre guides, undo/redo 50, enhance hook (S3 §1.10, §3.6) | S3 S7 |
| `CropCanvas` (photo) | 3:4 canvas with guides and clamped placement (S6 §1.3) | S6 |
| `ZoomPanStage` | pinch/double-tap/pan with bounds (exists as `src/features/preview/ZoomStage.tsx`; move to `src/ui` when reused) | S4 |
| `StepIndicator` | step pills + progress bar | S9 S10 |
| `RadioOptionRow` | selectable row with radio dot | S3 S10 |
| `ToggleChip` | capsule on/off chip | S3 S4 |
| `Stepper` | − / + integer with range (copies 1…200, page n of m) | S7 |
| `ConfidenceBar` | percentage + coloured progress by threshold | S9 |
| Share/save/print actions | already `src/services/print/actions.ts` | S4 S6 S7 S9 S10 |
| `PrivacyShield` | app-wide cover + unlock (S10 §1.5) | S10 |

## Apple-framework dependencies and browser replacements
| Swift dependency | Used for | Browser replacement |
|---|---|---|
| PhotosUI `PhotosPicker` | image selection (single/multi, max count) | `<input type="file" accept="image/*" [multiple]>`; cap count in code |
| VisionKit `VNDocumentCameraViewController` | camera scan with edge detection + perspective correction | camera `<input capture="environment">` + manual 4-corner homography warp (S7 §4.2); auto edges out of v1 |
| Vision `VNDetectFaceRectanglesRequest` | auto face framing of portraits | Shape Detection `FaceDetector` if present, else manual framing; optional bundled face model later (S6 §4.1) |
| CoreImage `CIColorControls` + `CIUnsharpMask` | "Enhance" | worker pixel loop: saturation 1.06, contrast 1.14, unsharp 0.32 σ 2 (S9 §4.4) |
| CoreImage `CIQRCodeGenerator` | batch QR codes (ECC M) | `qrcode-generator` (new dep) or own ISO 18004 encoder, vector modules, 4-module quiet zone (S8 §4.4) |
| CoreGraphics bitmap contexts (DeviceGray) | luma grids for grading and frame detection | OffscreenCanvas + `getImageData`, Rec.601 luma, JS box downscale (S9 §4.1) |
| ImageIO `CGImageSource` thumbnails | decode with EXIF orientation and pixel caps | `createImageBitmap` + existing `src/services/image/decode.ts` |
| CoreGraphics `CGPDFDocument` (import, unlock/print flags, rasterise) | PDF import validation and page previews | pdf-lib `PDFDocument.load` (rejects encrypted) for validation; `pdfjs-dist` (new dep) or iframe for raster preview (S7 §4.1, §4.3) |
| UIKit `UIGraphicsPDFRenderer` / CoreText | PDF writing, Arabic text | already ported: pdf-lib + canvas text raster (`textToPng`); needs multi-line wrap for batch text (S8 §4.2) |
| CryptoKit `SHA256` | duplicate image detection | `crypto.subtle.digest('SHA-256')` over decoded RGBA (S3 §4.2) |
| UIKit `UIPrintInteractionController` / `UIPrinterPickerController` (AirPrint) | print sheet, duplex, exact size, saved printer, direct print | `printPdf` (iframe print / share / open); duplex & 100 % via user hint only; no saved/direct printing (S4 §4.1) |
| `UIActivityViewController` | share sheet | Web Share API with download fallback (`src/services/print`) |
| `UIImpactFeedbackGenerator` / notification haptics | press and result haptics | `navigator.vibrate` (Android); no-op on iOS |
| LocalAuthentication `LAContext` | app lock | WebAuthn platform authenticator with user verification, UI lock only (S10 §4.1) |
| ScenePhase (active/inactive/background) | save on exit, re-lock, hide in switcher, cache purge | `visibilitychange` + `pagehide` (`flushOnPageHide` exists) |
| `@AppStorage` / UserDefaults | language, appearance, flags | localStorage (language/appearance) + `settingsStore` (flags) |
| `RelativeDateTimeFormatter` | "last calibrated / updated" | `Intl.RelativeTimeFormat` (`src/features/library/relativeTime.ts`) |
| File protection / tmp dir (`TemporaryExportStore`) | export files lifecycle | in-memory Blobs + object URLs; not applicable |

## Missing XCTests outside these slices (ported areas whose tests are not yet ported by name)
- `ImageStoreSecurityTests` (9 tests: name sanitising, orientation normalise on save, 8000 px downsample, thumbnail bound,
  missing file → nil, prune unreferenced, symlink escape) → blob store.
- `PrinterStoreMigrationTests` (10 tests) → `src/services/storage/migrations.ts` / `printerStore.ts`.
- `ProjectStorageRoundTripTests` (11 besides the 4 editor tests in S3) and DocumentStudioTests
  `testBackupCanBeRestoredAndThenReversed`, `testFutureProjectCannotBeOverwrittenByAnOlderDraft` → `projectRepo`.
- `DocumentStudioTests.testExportWriterRejectsForeignDestinationBeforeWriting` → not applicable in the browser.
