# S10 — App shell, onboarding, home dashboard, settings, privacy lock, localisation, error surfacing

Swift sources: `App/TibaeatiApp.swift` (APP), `Views/Onboarding/OnboardingFlowView.swift` (OFV),
`ViewModels/OnboardingFlowViewModel.swift` (OVM), `ViewModels/HomeDashboardViewModel.swift` (HVM),
`Services/JournalStore.swift` (JS), dashboard parts of `Views/Root/ModesHomeView.swift` (MHV),
`Views/Settings/SettingsScreen.swift` (SS), `ViewModels/SettingsViewModel.swift` (SVM), `Views/PrivacyShieldView.swift`
(PSV, includes `PrivacySettingsView`, `DeviceAuthentication`), `Core/AppError.swift`, `Helpers/Localization.swift`.

Already in TS: i18n runtime `src/app/i18n/*`, appearance `src/app/appearance.tsx`, app settings model with
`onboardingCompleted`, `privacyLockEnabled` (default false), `privacyHideInSwitcher` (default true), page margins
(`src/domain/models/appSettings.ts`, `settingsStore`), journal store `src/services/storage/journalStore.ts`, printer state,
error codes `src/domain/errors.ts` + `appError.*` strings, a home screen (`src/features/home`) with the mode list only, a
settings screen (`src/features/settings`) with language/appearance/printers/backup/storage/update/version.
**GAP** = Swift behaviour missing in TS. **WEB-DIFF** = deliberate web difference (keep).

---

## 1. Screens and navigation

### 1.1 App root (APP)
- Launch: run printer-store migration once (ported: `src/services/storage/migrations.ts`); DEBUG layout self-check.
- Persistent preferences: `appAppearance` ∈ {system (default), light, dark}; `appLanguage` ∈ {ar (default), en};
  `onboardingCompleted` (default false).
- Window content = `PrivacyShieldView { onboardingCompleted ? RootTabView : OnboardingFlowView(new VM) }`, both with locale =
  `appLanguage`, layout direction RTL iff `ar`, colour scheme from appearance (nil = system), accent tint.
- When the app goes to background (root tabs only): clear in-memory image caches. Web: drop decoded bitmap caches on
  `visibilitychange` → hidden.
- Navigation bars transparent, no shadow.
WEB-DIFF: web has no tab bar; Home has header icon buttons to Library and Settings. Keep. **GAP**: onboarding gate and
privacy shield wrapper.

### 1.2 Onboarding (OFV/OVM) — shown until `onboardingCompleted == true` — **GAP**
Full screen, nav bar hidden, padding horizontal = screen gutter. Top to bottom:
1. Header (`PremiumScreenHeader`): title + subtitle per step (§5 `onb.<step>.title|subtitle`), overlaid bottom-leading chip
   `onb.stepCounter{n, total=3}`. A11y combines "title. subtitle. counter".
2. Step body (opacity transition, ease-in-out 0.22 s):
   - welcome: three benefit rows (chevron, text, 46×46 icon tile): ruler.fill `onb.benefit1`,
     arrow.left.arrow.right.square.fill `onb.benefit2`, printer.fill `onb.benefit3`.
   - printer: scroll (max height 430) grouped by brand in order brother, canon, hp, epson, xerox, ricoh, kyocera, generic
     (groups with no profiles skipped; profiles in `PrinterProfileID.allCases` order). Group caption = brand title
     (`printerBrand.*`; generic = "طابعات عامة"). Row: title + 2-line subtitle (`printer.<id>.*`), radio icon; selected row
     accent stroke 1.6. Tap → `selectedProfile = profile`. A11y selected trait.
   - calibrate: card with nickname text field (placeholder `onb.nickname`, max **40** characters — longer input truncated
     to the first 40, autocorrect off) and two chips: selected profile title, `displayName`. Below: outline button
     `onb.printSheet` (printer icon, a11y hint `onb.printSheet.hint`) → `prepareTestSheet()`.
3. Spacer.
4. Navigation controls: [Back (outline, max width 130) — hidden on the first step] + [Next (filled) on steps 1–2 |
   `onb.done` (filled, checkmark) on the last step].
Share sheet when `shareSheetURL != nil` (dismiss clears it). Alert title `onb.notice`, OK `common.ok`, message
`errorMessage` (dismiss clears).
Entrance animation: header + 3 indexes, only on first appear.

### 1.3 Home dashboard parts (MHV:85-228) — **GAP** (TS home has the mode list only)
Above the mode list (S3 §1.2), top to bottom:
1. Header: `home.title` ("طباعتي"), subtitle `home.dashboard.subtitle`.
2. Printer status card: caption `home.printerStatus`; `activePrinterName` (one line) = `"{nickname} · {profile title}"` or the
   profile title when the trimmed nickname is empty; status chip: icon (warning triangle if stale; circle.dashed if no record;
   checkmark.seal otherwise) + text: no record → `home.cal.none`; stale → `home.cal.stale`; else
   `home.cal.last{relative}`; 58×58 printer icon tile. A11y: "caption. name. chip".
3. Resume section: caption `home.resume`; if `hasResumeTarget` → resume card (chevron, `resumeSubtitleText` one line,
   `home.resume.updated{relative}` only when `lastProjectUpdatedAt` set, refresh icon tile) → push
   `ProjectWorkspaceView(makeEditorViewModel())`; else empty-state card (icon square.and.pencil, `home.resume.empty.title`,
   `home.resume.empty.body`).
Relative time: `RelativeDateTimeFormatter`, locale = app language, `dateTimeStyle = .named` ("أمس", "yesterday", "قبل ٣ ساعات").
Web: `Intl.RelativeTimeFormat(lang, {numeric: 'auto'})` with the largest fitting unit (existing helper
`src/features/library/relativeTime.ts`).
Refresh: on appear, and when any pushed workspace disappears. Intro animation runs once per view lifetime; later appears show
everything immediately.

### 1.4 Settings (SS) — top to bottom
1. Header `settings.title` / `settings.subtitleSwift`.
2. Language card (`settings.language`, subtitle `settings.language.subtitle`, globe): option rows "العربية" (ar), "English" (en)
   — radio dot, selected = accent-soft fill + 1.01 scale. Tap sets `appLanguage` (UI re-renders in the new direction).
3. Appearance card (`settings.appearance`, subtitle `settings.appearance.subtitle`): `settings.appearance.systemSwift`
   ("حسب النظام"), light, dark.
4. Printer card (`settings.defaultPrinter`, subtitle `settings.defaultPrinter.subtitle`): button row with the selected printer
   display name + profile subtitle → printer profiles sheet (web: `/printers`, ported). AirPrint block: caption
   `settings.airprint.saved`, summary (`"{name} · {note}"`, name, or `settings.airprint.none`); buttons [Remove (trash,
   disabled when none) → clear + alert `settings.airprint.removed`] [Choose from network → system picker → save + alert
   `settings.airprint.savedName{name}`; error → its text]. Alert title `settings.printer`, button `settings.ok`
   ("موافق"). WEB-DIFF: drop the AirPrint block entirely (no browser API).
5. Privacy card (`PrivacySettingsView`) — §1.6. **GAP**.
6. Info card: sparkles tile, app name `app.name`, `settings.appDescription`; divider; rows `settings.versionSwift` = bundle
   short version (or "—"), `settings.design` = `settings.design.value`.
Web settings also has backup, storage, update sections (WEB-DIFF, keep).

### 1.5 Privacy shield (PSV:5-48) — **GAP**
Wraps the whole app. `locked = privacyLockEnabled && !unlocked` (`unlocked` in memory, starts false).
- Content is disabled and hidden from accessibility while locked.
- Cover shown when `locked || (privacyHideInSwitcher && scene not active)`: full background fill, lock.shield.fill icon
  (56 pt, teal), app name (title bold). When `locked && active`: prominent button `privacy.unlock` (lock.open icon, disabled
  while authenticating) and the last error text (footnote, centred).
- Scene → background: `unlocked = false` (re-locks). Scene → active while locked: authenticate automatically.
- Lock toggled ON: `unlocked = true` (no immediate lock-out). On first show while locked: authenticate.
- `authenticate()`: ignore if already running; device owner authentication (biometrics with passcode fallback), cancel
  button `common.cancel`, reason `privacy.reason`; success → `unlocked = true`, clear error; failure → error text.

### 1.6 Privacy settings (PSV:58-80) — **GAP**
Title row `privacy.title` (lock.shield). Toggle `privacy.lockToggle`: ANY change (on or off) first requires a successful
device authentication; only then the new value is stored; failure leaves it unchanged and shows the error (orange);
toggle disabled while authenticating. Toggle `privacy.hideToggle` (no auth). Footnote `privacy.note`.

### 1.7 Error surfacing (AppError + per-screen alerts)
- `AppError` cases and texts are ported as `appError.*` keys / `DomainError` codes. Every screen holds ONE optional message
  and shows a modal alert: editor/preview `common.error`; photos/documents `common.unableToComplete`; image picker
  `picker.openFailed`; batch `batch.importFailed` (+ inline cards); onboarding `onb.notice`; settings printer `settings.printer`.
  Dismissal clears the message. Messages are `error.localizedDescription`: AppError texts, or system text for others.
- Inline (non-alert) errors: preflight issues, warnings lists, batch failure card / validation caption, verification
  failure card, wizard rejection card, document preview error label.
Web: one shared `AlertDialog` fed by `messageFor(error)`; unknown errors → `error.message` (never a blank alert).

### 1.8 Localisation (Localization.swift)
`AppLanguage.current` = stored `appLanguage` if it is "ar"/"en", else Arabic. `text(arabic, english)` picks by current
language at call time. Views also read the stored value reactively (`@AppStorage`) so they re-render on change. Strings
computed in models (e.g. preflight titles, mode names) take the language at computation time — when the language changes,
cached reports keep the old language until recomputed. Web: `src/app/i18n` (keys, `{param}` interpolation); store language in
localStorage (as now).

---

## 2. User flows

### F1 First launch
1. No `onboardingCompleted` → onboarding at step welcome; `selectedProfile` = current active profile (default profile on a
   fresh install), `nickname` = current nickname.
2. Next → printer; pick a profile. Next → calibrate; optional nickname; optional "Print the test sheet":
   `settings = applyPrinterProfile(defaults, selectedProfile, nickname || nil)`; build calibration sheet PDF
   (`exportCalibrationSheetPdf`) with printer name = `displayName`; success → share sheet; failure → `onb.err.sheet`.
3. Done → `complete()`: save active printer (profile + nickname; web: add/activate a saved printer in the printer store),
   journal `recordCalibration(profileId)`, set `onboardingCompleted = true`, `didComplete = true`. The root swaps to the main
   UI because the flag changed.
4. Back from any step except the first goes to the previous step. Advance past the last / back before the first = no-op.
Edge: closing the app mid-onboarding → shows onboarding again from welcome (flag only set on Done).

### F2 Home refresh
`refresh()` (§3.2) on every appear and after a pushed workspace closes. Resume card opens the project in the router
(S3 §1.3).

### F3 Change language / appearance
Tap option → stored immediately; whole UI re-renders (direction flips for Arabic/English).

### F4 Enable app lock
Toggle ON → device auth prompt → success: stored ON and `unlocked = true` (current session stays open). Next time the app is
backgrounded it locks; returning prompts automatically.

### F5 Disable app lock
Toggle OFF → device auth → success: stored OFF. Cancelled → stays ON, error shown.

### F6 Hide in app switcher
When ON (default), leaving the app shows the cover (no auth needed when lock is off).

---

## 3. State and actions

### 3.1 OnboardingFlowViewModel
| Property | Default | Rule |
|---|---|---|
| `step` | welcome | welcome(0) → printer(1) → calibrate(2) |
| `selectedProfile` | active profile | |
| `nickname` | active nickname | view truncates to 40 chars |
| `didComplete` | false | |
| `shareSheetURL?` | nil | |
| `errorMessage?` | nil | |
| `isFirstStep` / `isLastStep` | | step == welcome / calibrate |
| `displayName` | | trimmed nickname empty → profile title; else `"{trimmed} · {title}"` |
Actions: `advance()`, `goBack()`, `setShareSheetURL`, `clearErrorMessage`, `prepareTestSheet()` (clears error first),
`complete()` (each call journals once; calling twice journals twice — see tests).
Injectables: preferences store, journal.

### 3.2 HomeDashboardViewModel (HVM:23-49)
`refresh()`:
1. `autosave = loadAutosavedProject()`; `newest = loadProjects()` max by `updatedAt`.
2. both: if `autosave.updatedAt >= saved.updatedAt` → `lastProject = autosave` (and `lastProjectUpdatedAt` NOT updated —
   keeps its previous value, see §7 Q1); else `lastProject = saved`, `lastProjectUpdatedAt = saved.updatedAt`.
   autosave only → `lastProject = autosave` (updatedAt not set). saved only → saved + its updatedAt. neither → both nil.
3. If `lastProject == nil` → `lastProjectUpdatedAt = nil`.
4. `lastCalibration = journal.lastCalibration`.
Derived: `hasResumeTarget = lastProject != nil`; `isCalibrationStale = record != nil && now − record.date > 30 days`
(strictly greater; window `30*24*60*60` s); `resumeSubtitleText` = `normalizedProjectName(name)` or `home.resume.empty.title`
text ("لا يوجد مشروع بعد") when none; `makeEditorViewModel()` = VM(project) or VM(mode: unifiedOnly) fallback.
Web sources: `projectRepo` listing (`src/services/storage/projectRepo.ts`), autosave slot (if the web keeps one), journal
`lastCalibration()`.

### 3.3 JournalStore (UI usage)
- `recordLastProject` — written by project storage on every library save (ported).
- `recordCalibration(profileId)` — only by onboarding completion in Swift.
- Reads: dashboard `lastCalibration`. One JSON doc; write failures are ignored (advisory).

### 3.4 SettingsViewModel
`appAppearance`, `appLanguage`, `pageMarginTop/Bottom/Leading/Trailing` (default 8; not shown on this screen),
`supportedLanguages = [ar, en]`, `supportedAppearances = [system, light, dark]`; printer display name
(`"{nickname} · {title}"` or title); AirPrint saved printer summary/save/clear (iOS only).

### 3.5 Privacy shield state
`privacyLockEnabled` (persisted, default false), `privacyHideInSwitcher` (persisted, default true), `unlocked` (memory),
`authenticating`, `errorMessage` (memory).

---

## 4. Algorithms not yet ported / Apple-only

### 4.1 Device authentication (LocalAuthentication) — Apple-only
What it does: `LAContext.evaluatePolicy(.deviceOwnerAuthentication)` shows Face ID / Touch ID with passcode fallback; succeeds
or throws (cancel, lockout, not enrolled, no passcode). No secret is stored by the app.
Browser equivalent (one line): WebAuthn platform authenticator with `userVerification: 'required'` — register a local
credential once when the lock is enabled (`navigator.credentials.create`, random challenge, RP = app origin, store the
credential id in settings) and call `navigator.credentials.get` to unlock; treat a resolved promise as success.
Caveats: this is a UI lock only (IndexedDB data is not encrypted, same as Swift relying on iOS data protection);
requires a secure context and platform authenticator — if unavailable, hide the lock toggle and show why.

### 4.2 Hide in app switcher
iOS swaps in the cover when the scene leaves `.active`. Browser: show the cover on `visibilitychange` (hidden) and
`pagehide`; iOS Safari may already have taken its tab snapshot, so protection is best-effort (state it in `privacy.note`).

### 4.3 Relative date formatting — see 1.3.

---

## 5. Strings
Existing keys reused: `app.name`, `home.title`, `settings.title`, `settings.language`, `settings.language.ar`,
`settings.language.en`, `settings.appearance`, `settings.appearance.light|dark`, `printerBrand.*`, `printer.*`,
`appError.*`, `common.cancel`, `common.ok`.

| key | ar | en |
|---|---|---|
| home.dashboard.subtitle | بطاقات وصور شخصية وجوازات ومستندات بقياساتها الفعلية. مشاريعك تُحفظ تلقائياً لتكملها بأي وقت. | Cards, portraits, passports and documents at their actual print size. Projects save automatically so you can continue anytime. |
| home.printerStatus | حالة الطابعة | Printer status |
| home.cal.none | لم تُسجَّل معايرة مقيسة بعد | No measured calibration yet |
| home.cal.stale | المعايرة أقدم من 30 يوماً — يُنصح بإعادتها | Calibration older than 30 days — recalibrate |
| home.cal.last | آخر معايرة {relative} | Last calibrated {relative} |
| home.resume | متابعة | Resume |
| home.resume.updated | آخر تحديث {relative} | Updated {relative} |
| home.resume.empty.title | لا مشاريع بعد | No projects yet |
| home.resume.empty.body | ابدأ مشروعك الأول باختيار نمط بطاقة من الأسفل، وستجد آخر مشروع هنا دائماً. | Start your first project with a card style below; your latest project will always appear here. |
| home.resume.none | لا يوجد مشروع بعد | No projects yet |
| onb.stepCounter | خطوة {n} من {total} | Step {n} of {total} |
| onb.welcome.title | مرحباً بك في طباعتي | Welcome to Tibaeati |
| onb.welcome.subtitle | منصة طباعة البطاقات الرسمية بدقة مختبرية: قياسات مقفلة، ووجه وظهر متطابقان رقمياً ضمن 0.001 مم. | Official card printing with laboratory-grade precision: locked dimensions and digitally aligned front/back within 0.001 mm. |
| onb.printer.title | اختر طابعتك | Choose your printer |
| onb.printer.subtitle | اختر ماركة وطابعتك لتُضبط الهوامش والمحاذاة مسبقاً. يمكنك تغييرها لاحقاً من الإعدادات. | Pick your brand and model so margins and alignment are pre-tuned. You can change it later in Settings. |
| onb.calibrate.title | اطبع ورقة اختبار | Print a test sheet |
| onb.calibrate.subtitle | ورقة الاختبار تقيس سحب الورق لدوبلكس طابعتك فعلياً، فتصلح أي انزياح بين الوجه والظهر من أول طباعة. | The test sheet measures your printer's actual duplex feed drift, correcting any front/back offset from the very first print. |
| onb.benefit1 | القياسات الرسمية مقفلة بالميكرومتر ولا تُصغّر أبداً | Official dimensions stay micrometre-locked and are never scaled |
| onb.benefit2 | كل ظهر مشتق من وجهه بانحراف رقمي أقل من 0.001 مم | Every back is derived from its front within 0.001 mm digital drift |
| onb.benefit3 | معايرة فعلية لطابعتك تصحح انزياح الدوبلكس | Real printer calibration corrects duplex feed drift |
| onb.nickname | اسم مألوف للطابعة (اختياري) | A familiar printer name (optional) |
| onb.printSheet | طباعة ورقة الاختبار | Print the test sheet |
| onb.printSheet.hint | يفتح ورقة معايرة دوبلكس جاهزة للطباعة | Opens a ready-to-print duplex calibration sheet |
| onb.back | رجوع | Back |
| onb.next | التالي | Next |
| onb.done | تم — ابدأ الاستخدام | Done — Start |
| onb.notice | تنبيه | Notice |
| onb.err.sheet | تعذر إنشاء ورقة المعايرة. يمكنك المتابعة ومعايرة الطابعة لاحقاً من الإعدادات. | Could not build the calibration sheet. You can continue and calibrate later from Settings. |
| settings.subtitleSwift | خصص اللغة والمظهر بالطريقة التي تناسبك | Customize the language and appearance the way you like. |
| settings.language.subtitle | اختر لغة واجهة التطبيق | Choose the app interface language |
| settings.appearance.subtitle | تحكم بمظهر التطبيق | Control the app appearance |
| settings.appearance.systemSwift | حسب النظام | System |
| settings.defaultPrinter | الطابعة الافتراضية | Default Printer |
| settings.defaultPrinter.subtitle | اختر بروفايل الطابعة واضبط طابعة AirPrint محفوظة للطباعة المباشرة | Choose a printer profile and save an AirPrint printer for direct printing. |
| settings.airprint.saved | طابعة AirPrint المحفوظة للطباعة المباشرة | Saved AirPrint Printer |
| settings.airprint.none | لم يتم اختيار طابعة AirPrint بعد | No AirPrint printer selected yet |
| settings.airprint.remove | حذف المحفوظة | Remove |
| settings.airprint.removed | تم حذف الطابعة المحفوظة | Saved printer removed |
| settings.airprint.choose | اختيار من الشبكة | Choose from network |
| settings.airprint.savedName | تم حفظ {name} للطباعة المباشرة | Saved {name} for direct printing |
| settings.printer | الطابعة | Printer |
| settings.ok | موافق | OK |
| settings.appDescription | تطبيق مخصص لترتيب وطباعة البطاقات بشكل دقيق | An app designed for accurate card arrangement and printing. |
| settings.versionSwift | الإصدار | Version |
| settings.design | التصميم | Design |
| settings.design.value | حديث وبسيط | Modern & Minimal |
| privacy.title | الخصوصية | Privacy |
| privacy.lockToggle | قفل التطبيق برمز الجهاز أو البصمة | Lock with device passcode or biometrics |
| privacy.hideToggle | إخفاء المحتوى عند تبديل التطبيقات | Hide content when switching apps |
| privacy.note | الصور والمشاريع محفوظة محلياً. يتطلب القفل إعداد رمز للجهاز. الإخفاء يحجب واجهة التطبيق عند مغادرته، ولا يمنع التقاط الشاشة أو مشاركة ملفات التصدير. | Images and projects are stored locally. App lock requires a device passcode. The switcher cover hides the interface when leaving; it does not block screenshots or sharing exported files. |
| privacy.unlock | فتح برمز الجهاز أو البصمة | Unlock with device authentication |
| privacy.reason | لحماية صور المستمسكات والمشاريع | Protect your document images and projects |
The `settings.airprint.*`, `settings.defaultPrinter.subtitle` (mentions AirPrint) keys are iOS-only; replace the subtitle in
the PWA with the existing `settings.printers.body`.

---

## 6. Tests to port (missing in TS by name)
| Swift test | Asserts |
|---|---|
| testNoProjectsAndNoAutosaveMeansEmptyResumeState | no projects/autosave → `hasResumeTarget` false, `lastProject` nil, subtitle = "لا يوجد مشروع بعد"/"No projects yet". |
| testSavedProjectBecomesResumeTargetWithTimestamp | one saved (−1 h) → target id/name match, `lastProjectUpdatedAt` set. |
| testNewerAutosaveWinsOverOlderSave | saved −2 h, autosave −60 s → target name "autosave". |
| testOlderAutosaveLosesToNewerSave | saved −60 s, autosave −2 h → target "الأحدث", updatedAt = saved's. |
| testMissingCalibrationIsNeutralNotStale | no record → not stale, record nil. |
| testRecentCalibrationIsFresh | record −2 days profile "brotherDCPT720DW" → not stale, profile id kept. |
| testCalibrationBeyondThirtyDaysIsStale | record −(30 d + 1 d) → stale. |
| testCalibrationJustInsideWindowIsStillFresh | record −(30 d − 60 s) → not stale. |
| testFlowStartsAtWelcomeAndAdvancesThroughThreeSteps | welcome/first → printer → calibrate/last; advance at last stays calibrate. |
| testBackNavigationReturnsToPreviousStep | printer → back → welcome; back again stays welcome. |
| testCompletionPinsOnboardingCompletedFlagOnce | select canonPixmaG3411, nickname "طابعة المكتب", complete → flag stored as boolean true, `didComplete`, journal 1 calibration with "canonPixmaG3411", active profile canonPixmaG3411. |
| testDefaultPathNeverShowsTheFlowTwice | fresh flag false; complete → true; second complete → journal count 2 (each call journals). |
| testPrepareTestSheetProducesShareableURLWithoutThrowing | `prepareTestSheet` yields a shareable file (web: a Blob) or a friendly error — exactly one of them. |
Fakes: project store returning saved list + autosave; journal recording calls.

---

## 7. Open questions
1. When the autosave wins the resume decision, `lastProjectUpdatedAt` is not updated (keeps a stale value or nil). Bug?
   Recommend `lastProjectUpdatedAt = autosave.updatedAt`.
2. Onboarding completion journals a "calibration" although nothing was measured, so the dashboard shows "Last calibrated
   just now" right after onboarding; real calibrations (manual, wizard, verification) never journal. Fix by journaling on every
   saved override and NOT at onboarding? (changes dashboard behaviour)
3. Does the web keep an autosave slot separate from the library (Swift legacy `loadAutosavedProject`)? If not, the dashboard
   resume rule reduces to "newest saved project".
4. WebAuthn as the lock mechanism: acceptable, or ship "hide on switch" only and drop the lock in the PWA?
5. Should onboarding create a saved printer entry in the web printer list (web model has a list; Swift has one selected
   profile)?

## 8. Resolved in the web build
1. Resume rule = newest saved project (no separate autosave slot on the web; every edit saves to the library). Q1/Q3.
2. Onboarding does NOT journal a calibration (nothing was measured); manual, wizard and verification saves do (D16). Q2.
3. Lock (D14): WebAuthn platform credential when available, otherwise (or by choice) a 6-digit PIN hashed with
   PBKDF2-SHA256 210k + 16-byte salt. Settings say it is a UI lock and data is not encrypted. The cover is a modal
   `<dialog>` above any other dialog; leaving the page (`pagehide` / hidden) re-locks; WebAuthn unlock waits for a tap
   (Safari needs a user gesture), no auto-prompt. Q4.
4. Onboarding adds (or re-activates an identical) saved printer and makes it active. Q5.
5. Error surfacing keeps the existing inline `role="alert"` messages per screen instead of one modal alert (never blank).
6. Not ported: AirPrint block (no browser API); clearing decoded caches on background (browsers evict bitmaps).
