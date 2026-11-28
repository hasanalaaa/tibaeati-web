# S3 — Card editor (Unified / Housing / Mixed), mode entry, root tabs

Swift sources: `Views/Tabs/ProjectEditorView.swift` (PEV), `ViewModels/ProjectEditorViewModel.swift` (VM),
`Views/Components/ImagePickerCardView.swift` (IPC), `Views/Components/ImageAdjustmentView.swift` (IAV),
`Views/Components/DuplexCardView.swift` (DCV), `Views/Root/ModesHomeView.swift` (MHV), `Views/Root/RootTabView.swift` (RTV),
`Services/ImageImportService.swift` (IIS), `Helpers/PremiumPressButtonStyle.swift` (PPB), `Helpers/PremiumComponents.swift`,
`Services/OutputOptimizationService.swift` (OOS), `Views/DocumentStudioView.swift:6-15` (ProjectWorkspaceView router).

Partial TS port already exists: `src/features/editor/model/{bulk,draft,editorState,normalize,placementMath,warnings}.ts`.
This spec is the reference to check it against; differences are called out with **TS-CHECK**.

---

## 1. Screens and navigation

### 1.1 Root tabs (RTV)
- Three tabs, each its own navigation stack: `home` (ModesHomeView, icon house), `projects` (library, already ported in
  `src/features/library`), `settings` (S10). Default tab `home`.
- On every tab change: light haptic, intensity 0.7 (RTV:39-43). Browser: optional `navigator.vibrate(10)`; no-op on iOS.
- Tab labels: see strings `nav.home`, `nav.library`, `nav.settings` (existing keys).

### 1.2 Mode entry on Home (MHV:27-50) — dashboard parts are S10
Mode list, top to bottom, each a tappable card (chevron, title, subtitle, 58x58 icon tile):
1. `unifiedOnly` icon creditcard → **new** `ProjectEditorView(VM(mode: .unifiedOnly))`
2. `housingOnly` icon rectangle → new editor
3. `mixed` icon rectangle.stack.fill → new editor
4. `personalPhotos` icon person.crop.rectangle → new `PersonalPhotosView(VM(mode:.personalPhotos))` (S6)
5. `passport` icon book.closed → new `DocumentStudioView(VM(mode:.passport))` (S7)
6. `documents` icon doc.on.doc → new `DocumentStudioView(VM(mode:.documents))` (S7)

Rules:
- Every tap creates a NEW project (new id). There is no "reuse current draft"; resuming is the dashboard Resume card (S10).
- When the pushed screen disappears: home re-shows all cards without animation and calls `HomeDashboardViewModel.refresh()`.
- Mode titles/subtitles: existing keys `mode.<mode>.title|subtitle`.
- "Empty section rule": the Resume section above the list shows `PremiumEmptyStateCard` (icon square.and.pencil, title
  `home.resume.empty.title`, message `home.resume.empty.body`) when `hasResumeTarget == false`; the mode list is always shown,
  never empty. Details in S10.

### 1.3 Workspace router (DocumentStudioView.swift:6-15)
`ProjectWorkspaceView(vm)` picks by `vm.project.mode`: `personalPhotos` → PersonalPhotosView, `passport|documents` →
DocumentStudioView, everything else → ProjectEditorView. Used by the dashboard Resume card and the library "open" action.
Web: one route `/project/:id` that loads the project then renders by mode.

### 1.4 ProjectEditorView (PEV:26-128)
Navigation bar visible, title area empty (header is in-content). Scroll content, max content width
`DesignTokens.Spacing.maxContentWidth`, horizontal padding 20. Top to bottom:

| # | Card | Contents |
|---|------|----------|
| 0 | Header | Title = mode display name (`mode.<mode>.title`). Subtitle = `editor.subtitle.mixed` if mode==mixed else `editor.subtitle.default`. |
| 1 | Progress | Pill `editor.progress.completed` value `"{completed}/{total}"` (visible cards). Right label: `editor.progress.ready` if `canGenerate` else `editor.progress.needImage`. Progress bar height 10, fill width = `completionProgress` fraction. |
| 2 | Locked template | Shield icon; title `editor.template.title`; mono line `templateDescription`; body `editor.template.body`; inset box with `idealImageResolutionDescription`. |
| 3 | Preflight | Icon checkmark.seal (canExport) / xmark.octagon; title `editor.preflight.title`; subtitle = `report.headline` (existing `preflight.headline.*`). Then the FIRST 4 issues (`report.issues.prefix(4)`), each: severity icon, title, detail. |
| 3b | Warnings | Only when `warnings` non-empty. Header `editor.warnings.title`; one row per warning string. |
| 4 | Project name | Header `editor.name.title`; text field bound to `projectName`, placeholder `editor.name.placeholder`, text aligned trailing. Button `editor.save.now` (min height 44), **disabled when `!hasAnySelectedImage && lastSavedAt == nil`**. Footnote: `editor.save.pending` if `hasUnsavedChanges`; else `editor.save.auto` if `lastSavedAt == nil`; else `editor.save.saved`. |
| 5 | Quick setup | Header `editor.quickSetup.title`. Three equal buttons, forced LTR order: compact, balanced, printSafe. Each: title (`marginPreset.*`), 2-line description (`editor.preset.desc.*`). Selected = `settings.marginPreset == preset` (accent-soft fill, accent stroke). Tap → `applyMarginPreset(preset)`. Height 76. |
| 6 | Paper size | Header `editor.paper.title`; navigation row: title = paper display name, subtitle = paper size text. Tap → paper sheet (1.5). |
| 7 | Margins | Header `editor.margins.title`; row title `"{top} / {bottom} / {right} / {left} مم"` (each `Int(rounded)`), subtitle `editor.margins.gapSummary`. Tap → margins sheet (1.6). |
| 8 | Printer calibration | Header `editor.calibration.title`. Segmented picker `editor.duplexEdge` over `longEdge|shortEdge` (`duplexEdge.*`). Margin fields: `editor.backOffsetX` → `backOffsetXMM`, `editor.backOffsetY` → `backOffsetYMM`. Scale fields: `editor.scaleX` → `backScaleX`, `editor.scaleY` → `backScaleY`. Status line = `registrationStatus` (success colour). Toggles: `flipBackHorizontally`, `flipBackVertically`, `showCropMarks`, `showRegistrationMarks`, `showSafeAreaInPreview`. |
| 9 | Export options | Header `editor.export.title`. Toggle `editor.export.autoTune` ↔ `settings.autoOptimizeForPrinter`; when switched ON → `optimizeForCurrentPrinterAndPaper()`. When ON, show `settings.autoOptimizationSummary` (existing key). Menu picker "DPI" over `[150,300,450,600]` labelled `"{dpi} DPI"`; value shown = `clampedExportDPI`; setting a value sets `exportDPI` AND `autoOptimizeForPrinter = false`. Outline button `editor.export.applyBest` (wand icon) → `optimizeForCurrentPrinterAndPaper()`. Help text `editor.export.help`. |
| 10 | Cards | Header `editor.cards.title`. For each kind in `mode.cardKinds` (mixed = unified then housing): kind section (1.7). |
| — | Spacer 140 | so the floating button never covers the last card |

Floating bottom bar (safe-area inset): capsule button, max width 270, height 58, title `editor.generate`, subtitle
`editor.generate.subtitle`. Disabled and opacity 0.55 when `!canGenerate`. Tap → `openPreview()`. Medium haptic on press.

Error alert: title `common.error`, OK button `common.ok`, message = `errorMessage`; dismiss sets `errorMessage = nil`.

Lifecycle (PEV:95-103):
- on appear: `refreshPrinterProfileFromSettings()`; entrance animation (header + 10 indexed cards); generate button fades in
  after 0.22 s.
- on disappear: `persistOnExit()`.
- scene phase becomes not active (background/inactive): `persistOnExit()`. Web: `visibilitychange` → hidden, and `pagehide`
  (use existing `flushOnPageHide` in `src/services/storage/autosave.ts`).

Navigation to preview: when `previewProject` becomes non-nil, push `PreviewScreen(PreviewViewModel(project: snapshot))` (S4).
**TS-CHECK**: the TS preview loads by project id from storage (`usePreview(projectId)`); therefore the web editor must save
(flush autosave) before navigating, or pass the snapshot. Swift passes an UNSAVED snapshot.

### 1.5 Paper size sheet (PEV:586-618)
Sheet, detents medium + large, nav title `editor.paper.title`. One row per `PaperSizeOption` (a5, a4, a3, letter, legal):
radio icon (filled when selected), name, size subtitle. Tap → set `settings.paperSize = option` and close.
Paper names: A5, A4, A3, "US Letter", "US Legal". Subtitles (Arabic-only in Swift): see strings `paper.<id>.subtitle`.

### 1.6 Margins sheet (PEV:620-638)
Large detent, title `editor.margins.title`. Seven number rows ("mm" unit label, decimal keypad, width 90, placeholder "0"):
top→`marginTopMM`, bottom→`marginBottomMM`, right→`marginTrailingMM`, left→`marginLeadingMM`, horizontal gap→`horizontalGapMM`,
vertical gap→`verticalGapMM`, safe area→`safeAreaMM`. No clamp in the field; normalization happens in
`ProjectValidator.normalized` (`src/domain/validation/normalize.ts`) on save/preview/layout. Editing these does NOT clear
`autoOptimizeForPrinter` (only presets and DPI do).

Note: right = trailing, left = leading — these are the stored names; in RTL Swift "right" maps to `marginTrailingMM`.
Keep the same field→key mapping regardless of UI language.

### 1.7 Kind section (PEV:498-574)
- If mode has >1 kind: row with pill `editor.kind.count` = number of cards of that kind, and kind name (`cardKind.*`).
- Bulk controls card (3 rows):
  - `editor.bulk.importFronts` → multi image picker, target (kind, front)
  - `editor.bulk.importBacks` → multi image picker, target (kind, back)
  - `editor.bulk.sameBack` → single image picker, applies to all cards of kind
  - `editor.bulk.addCard` → `addCards(kind, count: 1)`
  - `editor.bulk.csv` → opens BatchImportView sheet for this kind (S8); on generate → `loadBatchProject(project)`
- Card list: one `DuplexCardView` per card of this kind sorted by `order`. "Delete card" control is shown only when this kind
  has more than 1 card.
- Picker limits: bulk picker max 60 selections, images only; shared-back picker max 1.

### 1.8 DuplexCardView (DCV)
Card surface, top to bottom:
1. Header: [delete-card round button 34x34, trash icon, a11y `editor.card.delete`; rigid haptic 0.6 then `onDeleteCard`]
   (only when allowed) · completion dot back · completion dot front · spacer · title (`cardTitle`, e.g. "البطاقة الموحدة 1")
   + mono label `lockedMeasurementDescription` ("85.60 × 53.98 mm", always mm, `%.2f × %.2f mm`).
   Completion dot: checkmark.circle.fill (success) when that side has an image else circle.dashed; label `editor.side.front|back`.
2. Side toggle: two segments Front (default selected) / Back. Tap on the other segment: light haptic 0.7, animate flip.
   Tapping the selected segment does nothing.
3. CardFlip: front picker and back picker stacked; rotates 180° around Y (perspective 0.68), front opacity 1→0, back
   pre-rotated 180° opacity 0→1; scale 0.992 when back; spring(response 0.52, damping 0.84). Reduce motion: no rotation,
   cross-fade only.
Each side is an `ImagePickerCardView` with title `cardFrontTitle|cardBackTitle`, aspect = kind width/height.

### 1.9 ImagePickerCardView (IPC)
Top to bottom:
1. Row: pill `picker.ready`/`picker.readyValue` (only when an image exists) · title.
2. Preview box, aspect = card ratio, corner 24: thumbnail (max 1400 px) scaled-to-fill and clipped, OR placeholder icon +
   `picker.choose`. A11y: `"{title}. {picker.choose}"` or `"{title}. {picker.imageReady}"`.
3. Row: [Remove (warning colour, trash) — only when image exists and handler given] [Edit (sliders) — disabled + 50% opacity
   when no image].
4. Row: [Scan (doc.viewfinder, outline)] [Add/Change (filled accent): `picker.add` with plus when empty, `picker.change` with
   circular arrows when filled].
Behaviour:
- Scan: if device has no document scanner → alert message `picker.scanUnsupported`. Else open scanner (S7 §4.2). On complete:
  first page only; if zero pages → `picker.noPage`; cancel → close; failure → its message.
- Add/Change: single photo picker → bytes → `ImageImportService.decode`; failure → `appError.imageDecodingFailed` message.
- Alert title `picker.openFailed`, OK `common.ok`.

### 1.10 ImageAdjustmentView sheet (IAV), opened by Edit
Wrapped in its own nav stack, inline title `editor.editFront|editor.editBack`. Inputs: file name, aspect = card ratio,
binding to the card side placement, `onReplace` = `VM.replaceImage`. Top to bottom:
1. Header `adjust.title` / `adjust.subtitle`.
2. Preview card: chip `adjust.dragHint`; canvas (aspect = card ratio, corner 24) showing the full stored image
   scaled-to-fill, then `scale` and `offset` applied, clipped; drag + pinch simultaneously; optional grid overlay and
   centre-guides overlay.
3. History card: [Redo] [Undo] — each disabled + 50% opacity when its stack is empty.
4. Zoom card: header `adjust.zoom`; slider 1…2.5 step 0.01; text `adjust.zoomValue` "x{%.2f}"; chips `adjust.showGrid`
   (default ON), `adjust.showCenter` (default ON).
5. Precision card: header `adjust.precision`; 3x3 cross of 52 px round buttons: up (y −0.01), left/right (x ∓0.01), centre
   (scope icon → offsets 0,0), down (y +0.01); text `adjust.offsetValue` "X {round(x*100)}% / Y {round(y*100)}%".
6. Actions card: [Enhance (wand) → ImageEnhancementSheet, S9] [Smart Fit] [Full Reset].
No explicit save button: every change writes straight through the binding (and therefore triggers autosave).

Overlays: grid = dashed lines (5,5) at 25/50/75 % both axes, white 35 %, width 1. Centre = dashed (8,4) cross at 50 %,
accent 75 %, width 1.2.

### 1.11 Empty / loading / error states
- Editor never shows a loading state (project is in memory).
- Card side with no image → placeholder (1.9 §2); Edit disabled.
- Thumbnail missing on disk → placeholder (same as empty) — no error shown in the editor; preflight blocks later.
- All errors surface via the single editor alert (`errorMessage`), except picker-level errors (IPC alert).

---

## 2. User flows

### F1 Create and fill a card project
1. Home → tap Unified/Housing/Mixed. New VM(mode) (§3.1). Nothing is saved yet.
2. Default cards: unified = `CardKind.unified.lockedTemplate.defaultCardCount` cards, housing likewise, mixed = unified set then
   housing set (VM:59-73). (Counts come from `src/domain/templates.ts` `defaultCardCount`.)
3. User picks an image for a side → `setImage` → stored, placement suggested → `project` changes → autosave scheduled 500 ms →
   `saveProject` now passes its guard (has an image) → saved to library, journal `lastProject` recorded by storage.
4. Leaving the screen or backgrounding the app → `persistOnExit` (immediate save).

### F2 Bulk import fronts/backs
1. Tap Import fronts (or backs) → multi picker (max 60).
2. For each picked item: load bytes; decode with IIS; count failures. If failures > 0 → `errorMessage = editor.import.failed{count}`.
3. If ≥1 decoded → `setImages(images, kind, isFront)` (§3.4). This may OVERWRITE the failure message with the duplicate
   message (Swift order: failure message set first, then setImages sets duplicates message). Keep this order.
4. Picker state reset (items cleared, target cleared).
Edge: all picks fail → only the failure message; no card change. Selection beyond 200-card capacity → excess images dropped
silently (no message).
Web: `<input type="file" accept="image/*" multiple>` cannot cap at 60 → take the first 60 in selection order (decision, see §7).

### F3 Same back for all
1. Tap "Same back for all" → single picker. 2. Decode; on failure → failure message (count 1). 3. `applyBackToAll(image, kind)`.

### F4 Add / delete card
- Add: `addCards(kind, 1)`; at 200 total → error `editor.cards.max`.
- Delete: only offered when that kind has >1 card. Deletes the card, renumbers orders per kind. No confirmation. Images are
  not deleted from the store here (pruned by storage later).

### F5 Remove one side image
Remove → side file name nil, side placement reset to identity (1,0,0).

### F6 Adjust image
1. Edit (enabled only with image) → IAV sheet. 2. Drag/pinch/slider/nudge/reset; each committed change registers undo (§3.6).
3. Enhance → S9 sheet; Keep → `replaceImage(oldName, enhanced)` returns new name; IAV switches `activeFileName` to it so the
   canvas shows the new image. Discard → nothing. 4. Close sheet (swipe/back) → nothing else to do (already written).

### F7 Settings tweaks
- Preset tap → `applyMarginPreset` (turns auto-tune OFF, writes preset margins/gaps).
- DPI menu → sets DPI, turns auto-tune OFF.
- Auto-tune toggle ON → immediately re-tune (OOS). Toggle OFF → nothing else.
- Paper sheet → sets paper only (no re-tune until next `refreshPrinterProfileFromSettings` on appear; see §7).
- Scale fields clamp 0.97…1.03 on input. Offset/margin fields unclamped until normalization.

### F8 Generate → Preview
1. Tap Generate (enabled iff `canGenerate`). 2. `openPreview()`: if preflight `canExport` is false → `errorMessage` = first
   blocking issue detail, or `editor.preview.failed` if none. 3. Else name normalized (`normalizedProjectName`), snapshot
   normalized with `updatedAt = now` → push preview (S4). The project itself is not saved by this step.

### F9 CSV batch
Bulk "Import from CSV" → S8 sheet → on generate: `loadBatchProject(batch)` replaces the editor project (§3.4).

### F10 Resume from dashboard / library
`ProjectWorkspaceView(VM(project:))` → editor with an existing project (`lastSavedSnapshot = project`,
`lastSavedAt = project.updatedAt`).

---

## 3. State and actions (ProjectEditorViewModel)

### 3.1 Properties
| Property | Rule |
|---|---|
| `project: PrintProject` | Every assignment (including nested mutation) calls `scheduleAutosave()`. |
| `projectName: String` | On set, if `project.name != projectName` → `project.name = projectName` (which schedules autosave). |
| `previewProject?` | Non-nil triggers navigation to preview. |
| `errorMessage?` | Shown by alert; alert dismissal sets nil. |
| `isSaving` (read-only) | true only during the synchronous `saveProject` body. |
| `lastSavedAt?` | Date of last successful save. |
| `hasUnsavedChanges` | Computed in `scheduleAutosave`: `(hasAnySelectedImage || lastSavedSnapshot != nil) && normalized(project) != lastSavedSnapshot`. |
| `lastSavedSnapshot?` (private) | Normalized project last written. |

### 3.2 Initialisers
`init(mode)` (VM:22-38):
1. `PrintProject(name: "", mode, cards: defaultCards(mode))`.
2. `personalPhotos` → `personalPhoto = PersonalPhoto()`; `passport` → `documentJob = DocumentJob(.passportOpenPortrait)`;
   `documents` → `documentJob = DocumentJob(.a4)` (a4 sets marginMM 0).
3. `applySelectedPrinterProfile(settings)` (§3.5), then OOS apply, then `normalized`.
4. `projectName = ""`, schedule autosave (no-op save: guard fails).
TS: `createDraft` in `src/features/editor/model/draft.ts` (**TS-CHECK** that it does steps 2-3).

`init(project)` (VM:40-55): normalize, apply selected printer profile (only if changed), OOS, `projectName = name`,
`lastSavedSnapshot = initial`, `lastSavedAt = initial.updatedAt`, schedule autosave. Note: if the profile application or OOS
changed settings, the snapshot equals the changed project, so no save happens until the next edit (see §7).

### 3.3 Derived values
- `kindsInMode = mode.cardKinds` (`src/domain/modes.ts`).
- `cards(of kind)` = cards of kind sorted by `order`.
- `visibleCards`: unifiedOnly → unified cards; housingOnly → housing; mixed → unified then housing (array order, not sorted);
  other modes → [].
- `completedCardsCount` = visible cards with both sides (`isCardComplete`); `totalVisibleCardsCount`; `completionProgress` =
  0 if total 0 else completed/total.
- `hasAnySelectedImage` = `documentJob.pages` non-empty OR `personalPhoto.imageFileName != nil` OR any visible card has any image.
- `canGenerate = hasAnySelectedImage && !isSaving`.
- `templateDescription`: if `mode.primaryKind` exists → `"{kindName} · {lockedMeasurementDescription}"`, else (mixed)
  `editor.template.mixed`.
- `registrationStatus` = `registrationStatus(buildLayout(normalized(project)).registrationReport)` (`src/domain/layout/types.ts`).
- `idealImageResolutionDescription`: `bleed = max(0, bleedMM)*2`; `dpi = clampedExportDPI`; per kind in mode:
  `w = ceil(mmToPixels(width+bleed, dpi))`, `h = ceil(mmToPixels(height+bleed, dpi))`, item `"{kindName}: {w} × {h}"`; joined
  with `" · "`; wrapped in `editor.idealResolution` with `{dpi}` as `Int(dpi)`.
- `preflightReport = inspectPreflight(normalized(project), input)` (`src/domain/preflight/preflight.ts`; image facts from the
  blob store; `lowGrade` from S9 analysis).
- `warnings` (VM:311-323; TS `editorWarnings` in `warnings.ts`), in this order, each only when its condition holds:
  1. missingFront = visible cards without front > 0 → `editor.warn.missingFront{n}`
  2. missingBack > 0 → `editor.warn.missingBack{n}`
  3. oneSideOnly = visible cards where exactly one side is set > 0 → `editor.warn.oneSided{n}`
  4. `bleedMM < 1` → `editor.warn.lowBleed` (default bleed is 0, so this shows by default)
  5. `|backOffsetXMM| > 2 || |backOffsetYMM| > 2` → `editor.warn.bigCalibration`
- Export help: `exportQuality` text from `exportQualityDescriptionArabic` (existing keys `exportQuality.*`).

### 3.4 Actions
| Action | Exact rule | Calls |
|---|---|---|
| `applyMarginPreset(p)` | `autoOptimizeForPrinter = false`; `applyMarginPreset(p)` sets margins (top/bottom/leading/trailing) and gaps from `MARGIN_PRESET_VALUES[p]` and `marginPreset = p`. | `src/domain/models/projectSettings.ts` |
| `optimizeForCurrentPrinterAndPaper()` | OOS apply (§4.1). | `src/domain/printers/outputOptimization.ts` |
| `refreshPrinterProfileFromSettings(force=false)` | `applySelectedPrinterProfile(settings, force)` then OOS. Called on editor appear. | §3.5 |
| `setImage(image, entryID, isFront)` | Find card by id (missing → no-op). Save image to store (new file name). `placement = suggestedPlacement(image, card.kind)`. Write file name + placement to the side. Store error → `errorMessage`. | blob store; `placementMath.suggestedPlacement` |
| `removeImage(entryID, isFront)` | Side file name nil, placement identity. | — |
| `addCards(kind, count=1)` | `remaining = max(0, 200 - cards.count)`; `n = min(max(1,count), remaining)`; n==0 → `errorMessage = editor.cards.max` and stop. Append n cards (`order = cards.count` at append time), renumber. | — |
| `removeCard(id)` | Remove all with id, renumber. | — |
| `setImages(images, kind, isFront)` | Empty → return. Dedupe (§4.2); rejected>0 → `errorMessage = editor.import.duplicates{n}`. Unique empty → return. `available = unique.prefix(max(0, 200 - cards.count + emptySlots(kind,side)))`. Pass 1: iterate `cards` in ARRAY order; for cards of `kind` whose side is empty, assign next image. Pass 2: while images remain and `cards.count < 200`, append new card of kind and assign. Each assignment saves the image and sets suggested placement. Renumber. Any store error → `errorMessage`, project unchanged (cards written only at end). | TS `fillImages` in `bulk.ts` (**TS-CHECK** array-order pass) |
| `applyBackToAll(image, kind)` | Save image ONCE; every card of kind gets that back file name and `suggestedPlacement(image, kind)`. | TS `withSameBack` |
| `replaceImage(oldName, image) -> newName?` | Save as new file; replace `oldName` in EVERY card front and back across the project; placements unchanged; return new name; error → `errorMessage`, return nil. | — |
| `suggestedPlacement(image, kind)` | `imageRatio = w / max(h,1)`; `cardRatio = kindW / max(kindH,1)`; scale = `|imageRatio - cardRatio| > 0.3 ? 1.08 : 1`; offsets 0. | `placementMath.ts` |
| `bindingForPlacement(id, isFront)` | get: side placement or identity if card missing; set: writes `value.normalized` (scale 1…4, offsets ±1.5, non-finite → defaults). | `normalizePlacement` |
| `loadBatchProject(batch)` | `adopted = batch`; `adopted.settings = current project.settings`; `adopted.name = projectName.isEmpty ? batch.name : projectName`; `project = normalized(adopted)`; `projectName = project.name`. Mode and card set come from the batch (mode may change, e.g. unifiedOnly → housingOnly). The editor's project id becomes the batch project's id. | — |
| `openPreview()` | See F8. | `inspectPreflight`, `normalizedProjectName` |
| `saveProject()` | (1) guard `hasAnySelectedImage || lastSavedSnapshot != nil` else return silently. (2) cancel pending autosave. (3) `isSaving = true` (reset on exit). (4) If trimmed `projectName` empty → `projectName = "{modeDisplayName} · {createdAt short date + short time}"`. (5) `project.name = normalizedProjectName(projectName)`. (6) `snapshot = normalized(project)`; if `snapshot == lastSavedSnapshot` → `hasUnsavedChanges = false`, return. (7) `snapshot.updatedAt = now`. (8) storage save (throws → `errorMessage = error message`, `hasUnsavedChanges` stays true, `lastSavedAt` unchanged). (9) On success: `project = snapshot`, `lastSavedSnapshot = snapshot`, `lastSavedAt = snapshot.updatedAt`, `hasUnsavedChanges = false`; if the stored autosave slot holds the same id → clear it. (10) cancel autosave again (the `project = snapshot` assignment re-scheduled one). | `projectRepo.save` (`src/services/storage/projectRepo.ts`) |
| `persistOnExit()` | Cancel autosave, `saveProject()`. | — |
| `scheduleAutosave()` | Cancel previous task; compute `hasUnsavedChanges`; start task: sleep **500 ms** → if not cancelled → `saveProject()`. | `createAutosaver` / `AUTOSAVE_DELAY_MS = 500` |
| `renumber(cards)` | For each kind in `CardKind.allCases` order (unified, housing): assign `order = 0,1,2…` to cards of that kind in array order. | — |

Ordering guarantees: saves are serialized (Swift: main actor, synchronous). Web: keep one in-flight save; a newer debounced
save must not be overwritten by an older one finishing later (queue/chain writes).

### 3.5 applySelectedPrinterProfile(settings, force) (VM:263-269)
`profile` = active printer profile id; `nickname` = active nickname trimmed. If `!force` and
`settings.appliedPrinterProfileID == profile` and `settings.printerNickname == (nickname.isEmpty ? nil : nickname)` → return.
Else `applyPrinterProfile(settings, profile, nickname)` (`src/domain/printers/profiles.ts`; includes measured override).
TS: `applyStoredPrinter` in `draft.ts` (**TS-CHECK** same skip condition).

### 3.6 ImageAdjustmentView local state (IAV)
| State | Default | Rule |
|---|---|---|
| `workingScale` | set to `placement.scale` on appear | slider & pinch write it and `placement.scale` |
| `dragTranslation` (live) | 0 | display offset = rubberBand(placement.offset*size + drag, ±0.9*size) |
| `pinch` (live) | 1 | display scale = rubberBand(workingScale*pinch, 1, 2.5) |
| `showGrid`, `showCenterGuides` | true | toggle chips |
| `undoStack`, `redoStack` | [] | normalized placements |
| `sliderOrigin?` | nil | placement at slider drag start |
| `activeFileName` | init file name | replaced after Enhance → Keep |
Constants: `nudgeStep 0.01`, `minScale 1.0`, `maxScale 2.5`, `maxOffsetFraction 0.9`, rubber-band resistance 0.55:
`rb(v,lo,hi) = v<lo ? lo-(lo-v)*0.55 : v>hi ? hi+(v-hi)*0.55 : v` (IAV:41-45).

Commits:
- Drag end: if size>0: `x = clamp(offX + dx/width, -0.9, 0.9)`, `y = clamp(offY + dy/height, -0.9, 0.9)`; animate
  spring(0.22, 0.82); `registerUndo(before)`.
- Pinch end: `workingScale = clamp(workingScale*mag, 1, 2.5)`; `placement.scale = workingScale`; registerUndo.
- Slider: on drag begin store `sliderOrigin = placement`; on end `registerUndo(sliderOrigin)`. Each change writes scale live.
- Nudge: clamp ±0.9 per axis; registerUndo; light haptic 0.5.
- Centre: offsets 0; registerUndo.
- Smart Fit: `workingScale = max(1, workingScale)`; offsets 0 (scale effectively unchanged; behaves as "centre"); registerUndo.
- Full Reset: placement identity, `workingScale = 1`; registerUndo.
- `registerUndo(prev)`: if `normalized(prev) == normalized(current)` → ignore. Push prev; keep last **50**; clear redo.
- Undo: pop undo, push current to redo, set placement + workingScale; soft haptic 0.6. Redo symmetric.
TS: `placementMath.ts` (`NUDGE_STEP`, `HISTORY_LIMIT_ADJUST = 50`, `smartFit`, `centre`, `fullReset`). Note TS also has a
100-step project history in `editorState.ts` — that is a web addition, not in Swift.

Arrow mapping (IAV:250, 267): first button in the row = `isArabic ? arrow.right : arrow.left`, action x −0.01; last button =
`isArabic ? arrow.left : arrow.right`, action x +0.01. In RTL the first button is on the right. See §7 Q3.

### 3.7 Interaction feedback (PPB, PremiumComponents) — behaviour only
- Press style (`PremiumPressButtonStyle`): while pressed: scale `pressedScale` (default 0.985), opacity `pressedOpacity`
  (default 0.96), brightness −0.01, white 3 % overlay; spring(response 0.22, damping 0.82). One impact haptic per press-down,
  intensity 0.75, style given (light default). Reduce motion: no scale/brightness, opacity still applies, no animation.
  Per-control values used in this slice: generate 0.988/0.97/medium; bulk controls 0.98/0.97/light; picker scan
  0.992/0.98/medium; secondary picker buttons 0.992/0.98/light; adjust buttons 0.98–0.99/0.97.
- Entrance motion: hidden = opacity 0, y +offset (default 22), scale 0.985, blur 2; reduce motion = opacity only.
  `runHeaderAndIndexes`: header springs in (0.48, 0.86); index i appears after `0.08 + i*0.05` s with spring(0.46, 0.86).
- Disabled `PremiumActionButton`: opacity 0.55. Loading card pulses scale 0.98↔1.04 every 1.15 s (off with reduce motion).
Web: CSS transitions on `:active`, `@media (prefers-reduced-motion: reduce)`, `navigator.vibrate` where supported (no iOS).
Build once as shared UI (see README).

---

## 4. Algorithms not yet ported

### 4.1 Output optimisation — PORTED (`src/domain/printers/outputOptimization.ts`). Reference only.

### 4.2 Bulk import deduplication (VM:189-211)
Input: decoded images in selection order. Output: `(unique[], rejectedDuplicates)`.
1. For each image compute `hash = SHA-256(pngData(image) ?? jpegData(q=1.0))` as lowercase hex. Unencodable → keep (never
   treated as duplicate).
2. Keep the first occurrence of each hash; `rejected = images.count - unique.count`.
Semantics: duplicates are by DECODED PIXELS (two byte-different files with identical pixels are duplicates).
Browser equivalent: draw each decoded bitmap to an OffscreenCanvas, `getImageData`, hash `width|height|RGBA bytes` with
`crypto.subtle.digest('SHA-256')`. Cheaper alternative (hash original file bytes) changes semantics only for re-encoded
copies; acceptable if documented.

### 4.3 Image import decode (IIS) — mostly PORTED (`src/services/image/decode.ts` `decodeImage`, `MAX_DECODE_PIXELS`)
Swift rules to verify (**TS-CHECK**):
- Reject: empty data, `> 80*1024*1024` bytes, unreadable header, width/height ≤0 or non-finite → `imageDecodingFailed`.
- `ratio = min(1, sqrt(24_000_000 / (w*h)))`; `largestSide = min(8000, max(w,h) * ratio)`; decode a thumbnail with the EXIF
  orientation applied and longest side = `max(1, Int(largestSide))`.
- Stored by the image store re-encoded (JPEG q 0.96, PNG if alpha) — that is the storage slice (ported).

### 4.4 Document scanner (VisionKit) — see S7 §4.2 (shared).

---

## 5. Strings
Existing keys reused (do not re-add): `nav.home`, `nav.library`, `nav.settings`, `mode.*`, `cardKind.*`, `card.title.*`,
`card.side.*`, `duplexEdge.*`, `marginPreset.*`, `exportQuality.*`, `settings.autoOptimizationSummary`, `preflight.*`,
`appError.*`, `duplex.status.*`.

| key | ar | en |
|---|---|---|
| common.error | خطأ | Error |
| common.ok | حسناً | OK |
| editor.subtitle.mixed | أضف الموحدة والسكن في مشروع واحد. يُنشأ PDF متسلسل: الموحدة وجه/ظهر أولاً، ثم السكن وجه/ظهر. | Add Unified and Housing in one project. The PDF is sequenced Unified front/back first, then Housing front/back. |
| editor.subtitle.default | نظّم الصور والهوامش والطباعة بدقة ثم انتقل إلى المعاينة النهائية. | Arrange images, margins, and printing accurately before the final preview. |
| editor.progress.completed | البطاقات المكتملة | Completed cards |
| editor.progress.ready | جاهز للتوليد | Ready |
| editor.progress.needImage | أضف صورة واحدة على الأقل | Add one image at least |
| editor.template.title | قالب رسمي محمي | Protected official template |
| editor.template.body | لا يقوم التطبيق بتصغير البطاقة أو تمديدها. يتم تعديل الهوامش والمسافات فقط للحفاظ على القياس الأصلي والترتيب الأوتوماتيكي. | The app never shrinks or stretches the card. Only margins and gaps are adjusted to preserve the original dimensions and automatic arrangement. |
| editor.template.mixed | البطاقة الموحدة 85.60 × 53.98 مم ثم بطاقة السكن 90.00 × 60.00 مم · ملف PDF واحد متسلسل | Unified 85.60 × 53.98 mm then Housing 90.00 × 60.00 mm · one sequential PDF |
| editor.idealResolution | الدقة المثالية لكل جهة عند {dpi} DPI، شاملة النزف: {list} بكسل أو أعلى. | Ideal per-side resolution at {dpi} DPI including bleed: {list} pixels or higher. |
| editor.preflight.title | فحص ما قبل الطباعة | Print preflight |
| editor.warnings.title | تنبيهات قبل التوليد | Warnings before generate |
| editor.warn.missingFront | {count} بطاقة بدون صورة أمامية | {count} cards have no front image |
| editor.warn.missingBack | {count} بطاقة بدون صورة خلفية | {count} cards have no back image |
| editor.warn.oneSided | {count} بطاقة ستخرج بوجه واحد فقط | {count} cards will print on one side only |
| editor.warn.lowBleed | هامش النزف منخفض وقد يظهر فراغ أبيض بعد القص | The bleed is low and may leave a white edge after cutting |
| editor.warn.bigCalibration | معايرة الظهر كبيرة؛ نفّذ تجربة طباعة أولاً | The back calibration is large; run a test print first |
| editor.name.title | اسم المشروع | Project Name |
| editor.name.placeholder | مثال: بطاقات فلان | Example: Ahmed Cards |
| editor.save.now | حفظ المشروع الآن | Save project now |
| editor.save.pending | تعديلات بانتظار الحفظ… | Changes waiting to save… |
| editor.save.auto | يُحفظ تلقائياً بعد إضافة الصور وعند الخروج. | Saved automatically after adding images and when leaving. |
| editor.save.saved | محفوظ في المشاريع · تُحفظ التعديلات تلقائياً | Saved in Projects · changes save automatically |
| editor.quickSetup.title | قوالب وتجهيز سريع | Templates & quick setup |
| editor.preset.desc.compact | أسرع وأكثر عدد | Fastest |
| editor.preset.desc.balanced | توازن جيد | Balanced |
| editor.preset.desc.printSafe | أفضل أمان للقص | Safest |
| editor.paper.title | حجم الورق | Paper size |
| paper.a5.subtitle | 148 × 210 مم | TODO-en |
| paper.a4.subtitle | 210 × 297 مم | TODO-en |
| paper.a3.subtitle | 297 × 420 مم | TODO-en |
| paper.letter.subtitle | 8.5 × 11 إنش | TODO-en |
| paper.legal.subtitle | 8.5 × 14 إنش | TODO-en |
| editor.margins.title | الهوامش | Margins |
| editor.margins.summary | {top} / {bottom} / {right} / {left} مم | TODO-en |
| editor.margins.gapSummary | التباعد {h} × {v} مم | Gap {h} × {v} mm |
| editor.margin.top | أعلى | Top |
| editor.margin.bottom | أسفل | Bottom |
| editor.margin.right | يمين | Right |
| editor.margin.left | يسار | Left |
| editor.margin.gapH | تباعد أفقي | Horizontal Gap |
| editor.margin.gapV | تباعد عمودي | Vertical Gap |
| editor.margin.safeArea | المساحة الآمنة | Safe Area |
| unit.mm | مم | mm |
| editor.calibration.title | معايرة الطباعة | Printer calibration |
| editor.duplexEdge | حافة قلب الورقة | Duplex binding edge |
| editor.backOffsetX | إزاحة ظهر أفقي | Back X Offset |
| editor.backOffsetY | إزاحة ظهر عمودي | Back Y Offset |
| editor.scaleX | تصحيح تمدد أفقي | Horizontal feed scale |
| editor.scaleY | تصحيح تمدد عمودي | Vertical feed scale |
| editor.flipH | عكس صورة الظهر أفقياً | Flip back image horizontally |
| editor.flipV | عكس صورة الظهر عمودياً | Flip back image vertically |
| editor.cropMarks | إظهار علامات القص | Show crop marks |
| editor.registrationMarks | إظهار علامات التسجيل | Show registration marks |
| editor.safeAreaPreview | إظهار المساحة الآمنة في المعاينة | Show safe area in preview |
| editor.export.title | خيارات التصدير | Export options |
| editor.export.autoTune | ضبط تلقائي حسب الطابعة والورق | Auto tune for printer and paper |
| editor.export.applyBest | تطبيق أفضل إعدادات تلقائيًا الآن | Apply best settings now |
| editor.export.dpiOption | {dpi} DPI | {dpi} DPI |
| editor.export.help | الدقة الحالية {dpi} DPI - {quality}. كلما زادت الدقة زاد حجم الملف ووقت التصدير. | Current resolution: {dpi} DPI. Higher quality creates larger files and longer export times. |
| editor.cards.title | البطاقات | Cards |
| editor.kind.count | عدد | Count |
| editor.bulk.importFronts | استيراد أوجه | Import fronts |
| editor.bulk.importBacks | استيراد أظهر | Import backs |
| editor.bulk.sameBack | نفس الظهر للكل | Same back for all |
| editor.bulk.addCard | إضافة بطاقة | Add card |
| editor.bulk.csv | استيراد من CSV | Import from CSV |
| editor.generate | توليد | Generate |
| editor.generate.subtitle | أنشئ المعاينة النهائية مباشرة | Generate the final preview instantly |
| editor.editFront | تعديل الوجه | Edit Front |
| editor.editBack | تعديل الظهر | Edit Back |
| editor.import.failed | تعذر فتح {count} من الصور المحددة. | {count} selected images could not be opened. |
| editor.import.duplicates | تم رفض {count} صورة مكررة أثناء الاستيراد. | {count} duplicate image(s) were rejected during import. |
| editor.cards.max | وصل المشروع إلى الحد الأقصى للبطاقات. | This project has reached the maximum card count. |
| editor.preview.failed | تعذّر تجهيز المعاينة بسبب فحص ما قبل الطباعة. | The preview could not be prepared because preflight failed. |
| editor.defaultName | {mode} · {dateTime} | {mode} · {dateTime} |
| editor.side.front | الوجه | Front |
| editor.side.back | الظهر | Back |
| editor.card.delete | حذف البطاقة | Delete card |
| editor.card.lockedSizeA11y | القياس المحمي {size} | Locked size {size} |
| picker.ready | جاهزة | Ready |
| picker.readyValue | تم | OK |
| picker.choose | اختر صورة | Choose Image |
| picker.add | إضافة صورة | Add Image |
| picker.change | تغيير الصورة | Change Image |
| picker.edit | تعديل | Edit |
| picker.remove | حذف | Remove |
| picker.scan | مسح بالكاميرا | Scan |
| picker.imageReady | الصورة جاهزة | Image ready |
| picker.scanUnsupported | المسح بالكاميرا غير مدعوم على هذا الجهاز. | Document scanning is not supported on this device. |
| picker.noPage | لم يتم التقاط أي صفحة. | No page was captured. |
| picker.openFailed | تعذر فتح الصورة | Unable to Open Image |
| adjust.title | تعديل الصورة | Image Adjustment |
| adjust.subtitle | حرّك الصورة وكبّرها بدقة مع شبكة ومحاذاة أوضح | Move and zoom the image precisely with clearer guides and alignment. |
| adjust.dragHint | اسحب الصورة لتغيير موضعها داخل البطاقة | Drag the image to adjust its position inside the card |
| adjust.redo | إعادة | Redo |
| adjust.undo | تراجع | Undo |
| adjust.zoom | التكبير | Zoom |
| adjust.zoomValue | التكبير الحالي: x{scale} | Current zoom: x{scale} |
| adjust.showGrid | إظهار الشبكة | Show Grid |
| adjust.showCenter | إظهار المركز | Show Center |
| adjust.precision | محاذاة دقيقة | Precision Alignment |
| adjust.offsetValue | الإزاحة الحالية: X {x}% / Y {y}% | Current offset: X {x}% / Y {y}% |
| adjust.enhance | تحسين | Enhance |
| adjust.smartFit | ضبط ذكي | Smart Fit |
| adjust.reset | إعادة ضبط كاملة | Full Reset |

Format notes: `{scale}` `%.2f`; percentages `Int(round(v*100))`; `editor.margins.gapSummary` values via `trim` (1 decimal,
integer when whole: `r = round(v*10)/10; r==round(r) ? Int(r) : "%.1f"`).

---

## 6. Tests to port (not yet in TS by name)
| Swift test | File | Asserts |
|---|---|---|
| testBulkDedupKeepsFirstOccurrenceAndCountsRejected | ScanAnalysisTests | images `[a,b,a,c,b,a]` (a = 900x560 bar pattern, b/c solid 120x80) → unique 3, rejected 3. |
| testAllUniqueImportPassesThroughUntouched | ScanAnalysisTests | 5 solid images of hues 0,0.2,…,0.8 → unique 5, rejected 0. |
| testImageImporterRejectsInvalidBytesAndRespectsPixelBudget | DocumentStudioTests | decode("not an image") throws; 7000x1000 red JPEG (q 0.8) decodes to w*h ≤ 24,000,000 and w/h = 7 ±0.01. |
| testLeavingEditorImmediatelyPersistsLatestImagesAndPlacement | ProjectStorageRoundTripTests | for each of unifiedOnly/housingOnly/mixed: set card[0] front "portrait.jpg", offsetX 0.12, `persistOnExit` → saved project has them and non-empty name; then offsetY −0.08, `persistOnExit` → still exactly 1 project with that id, offsetY −0.08. |
| testEmptyEditorDoesNotPolluteLibraryOrOverwritePreviousDraft | ProjectStorageRoundTripTests | autosave slot holds draft "عمل سابق"; new empty unified editor `persistOnExit` → library empty, autosave id still the draft's. |
| testEditsAutomaticallyBecomeLibraryProjects | ProjectStorageRoundTripTests | housing editor, set card[0] back "back.jpg", wait 0.8 s → library first id == editor id (500 ms debounce). |
| testFailedSavePreservesDirtyStateAndCanBeRetried | ProjectStorageRoundTripTests | storage made unwritable; `persistOnExit` → `errorMessage` set, `lastSavedAt` nil, `hasUnsavedChanges` true; storage restored; `saveProject` → `lastSavedAt` set, `hasUnsavedChanges` false, project saved. |
| testAdoptingBatchKeepsGeneratedProjectNameInEditor | BatchGenerationTests | editor(unifiedOnly) with empty name `loadBatchProject(PrintProject(name:"CSV cards", mode:.housingOnly))` → `projectName == "CSV cards"`, mode housingOnly. |

---

## 7. Open questions
1. Paper size change (sheet) does not re-run auto-tune even when `autoOptimizeForPrinter` is on (only appear/toggle/button do).
   Bug or intentional? Recommend: re-run OOS when paper changes and auto-tune is on (decide before porting).
2. `init(project:)` applies profile/OOS changes but sets the snapshot to the changed project, so those changes are not saved
   until another edit. Keep?
3. Nudge arrows in Arabic: the right-hand button shows "→" but moves the image left (x −0.01). Probably a mirroring bug.
   Recommend physical mapping (button with → moves right) in the web port.
4. `loadBatchProject` adopts the batch project's id; the previous editor project (if saved) stays in the library as a separate
   project. Intended?
5. Default project name uses the device locale date format (`DateFormatter.localizedString`), not the app language.
   Web: use `Intl.DateTimeFormat(appLanguage, {dateStyle:'short', timeStyle:'short'})`? (decision)
6. Browser file input cannot cap selection at 60; proposed: take the first 60 and show no message (Swift never shows one).
7. Smart Fit is effectively "centre" (scale ≥1 always holds). Keep as-is for parity.
8. Bulk failure message can be replaced by the duplicate message in the same import (single alert slot). Keep or join both?
