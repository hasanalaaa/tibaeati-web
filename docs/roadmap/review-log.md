# Review log

Every external critique of [plan.md](plan.md) is triaged here, one row per finding, so a rejected
argument is not re-litigated. Verdicts: `accept`, `partial`, `reject` (with evidence: file:line,
measurement or a §1 rule), `verify` (becomes a task that checks before deciding).

## Round 1 — 2026-11-29, plan v1.0 → v1.1

Reviewers (same prompt, independent):

- **G** — Gemini, no repository access (32 findings).
- **A** — Antigravity, read the repository and `dist/` (45 findings).
- **C** — Codex, read the repository at `c934dd9` (43 findings).

120 findings merged into 81 themes. Code claims marked _checked_ were re-read by the author at
`c934dd9` before the verdict.

Totals: 71 accept, 7 partial, 2 verify, 1 reject. Biggest lessons: the v1.0 calibration design was
mathematically wrong (T01), and several "current state" facts were written from memory instead of
read from code (T60).

### Calibration, verification, measurement physics

| # | Finding | Sources | Sev | Verdict | Reason | Plan change (v1.1) |
|---|---|---|---|---|---|---|
| T01 | Homography fitted from printed markers to nominal coordinates absorbs the printer's own scale/offset/skew, so it measures nothing | A1, C2 | crit | accept | Correct: `H` contains the whole affine group, so fitting marker→nominal cancels `A_printer`. The author's error | §5.12 rewritten around an explicit measurement model; marks are measured inside the **paper-edge frame**, never fitted to their own nominal positions |
| T02 | Front and back normalised independently lose the common paper frame, so drift reads ~0 | A2 | crit | accept | Follows from T01 | VER measures each side's marks relative to its own detected paper edges, then mirrors (§5.13) |
| T03 | Scanner scale is not an independent reference; a scan measures scanner∘printer | G1, C2 | crit | accept | No ground truth separates them. The error matters only over long distances | Absolute scale comes **only** from the user's ruler reading. Scans measure short distances (offsets, drift) where a 0.3 % scale error is < 0.1 mm |
| T04 | Phone-photo targets (0.05 %, 0.1 mm) beat lens distortion, curl parallax and the ID-1 tolerance (±0.12 mm) | G6, C22, A12 | high | accept | Physics and ISO/IEC 7810 tolerance. Reviewers' replacement numbers are also guesses | Numeric targets removed until P0 measures an uncertainty budget. Phone photos are used for drift only, with a tilt gate |
| T05 | No "Fit to page" detector; a 96 % print becomes a +4 % calibration | G15 | high | accept | Cheap and decisive: healthy printers sit within ±1.5 %, fit-to-page shrinks 3–7 % | P1 item CAL-FIT: refuse any measured scale beyond ±2 %, with a specific message |
| T06 | Duplex feed jitter makes a 2-run loop chase noise | G16, A12 | high | partial | Principle accepted; the quoted ±0.3–1.0 mm is unmeasured | VER averages ≥ 2 sheets, damps corrections, stops below a deadband set from measured jitter |
| T07 | 95 % least-squares intervals ignore systematic error | C23 | high | accept | Correct statistics | Fit scatter and calibration uncertainty reported separately |
| T08 | Calibration/verification hard-code A4; PhotoPick reads only page 1 of a 2-page PDF | A2, A45 | crit | accept | _checked_ `pipeline.ts:26`, `solver.ts:78-79`, `PhotoPick.tsx:37` | Hotfix H5 (page choice) and P1 CAL-PAPER (thread the paper size) |
| T09 | Printer calibration changes never reach existing projects | A11 | crit | accept | _checked_ `draft.ts:59-61`: `upToDate` compares only profile id and nickname | Hotfix H3 |
| T10 | A 6-DOF affine cannot live in axis-aligned `LayoutSlot.rect` and can change card size | A7, C5 | crit | accept | _checked_ settings hold offsets + X/Y scale only; static skew is mostly per-sheet noise | DUPLEX affine **cut**; model stays 4-DOF |
| T11 | ArUco 4×4 needs a minimum-distance dictionary | A44 | low | partial | Moot: v1.1 uses filled circles + one orientation mark inside the paper frame; nothing is decoded | ADR-0004 removed |

### Data safety and storage

| # | Finding | Sources | Sev | Verdict | Reason | Plan change (v1.1) |
|---|---|---|---|---|---|---|
| T12 | Data-safety items sit in P5 | G3, A9 | crit | accept | Data loss outranks features | Moved to P0 |
| T13 | Page-hide flush not awaited; `saveNow` swallows errors | C3 | crit | accept | _checked_ `autosave.ts:46-53`, `useProjectEditor.ts:226` `.catch(() => undefined)` | Hotfix H2 |
| T14 | `kv` docs have no migrations; failed parse → defaults, next update overwrites | A4 | crit | accept | _checked_ `kvDoc.ts:14-21` (a `.corrupt` copy exists, but saved printers vanish from the UI) | P0 F7: kv migrations, `newerVersion` refusal instead of reset |
| T15 | Restore awaits `blob.arrayBuffer()` inside a Dexie transaction | A3 | crit | verify | _checked_ `backup.ts:284-294` → `blobStore.ts:45`. Likely fails in real IndexedDB; fake-indexeddb hides it; no e2e covers restore | Hotfix H1: reproduce in WebKit e2e, then read bytes before the transaction |
| T16 | One-blob AES-GCM backup needs ~2–3× RAM; nonce/AAD unspecified | G2, A3, C33 | crit | accept | Web Crypto has no streaming encrypt | DATA-1: chunked AEAD (4 MiB, counter nonce, header+index+final flag as AAD), mobile cap |
| T17 | At-rest encryption (PIN/PRF) weak, brittle, risks permanent loss | G25, A8, C34 | high | accept | 10⁶ PIN keys; PRF varies; the OS already encrypts storage | DATA-5 **cut** |
| T18 | Blob GC races tabs, undo stack, debounced autosave | G24, A31, C35 | high | accept | Correct | `orphanedAt` mark, 7-day sweep, Web Locks lease per open editor, recheck before delete |
| T19 | Backup cross-version policy undefined | G26 | med | accept | zod strips unknown keys; an older app could drop newer fields | Newer `formatVersion` refused with "update the app first" |
| T20 | `QuotaExceededError` shown as generic failure; partial import orphans | A37 | med | accept | _checked_ `useProjectEditor.ts:62-64` | P0: `storageFull` error + link; roll back a failed batch |
| T21 | Eviction detection must cover macOS Safari and CacheStorage | A9 | med | accept | `navigator.standalone` is iOS-only | `display-mode: standalone` + WebKit + `persisted()` |
| T22 | PWA update needs cross-tab coordination | C32 | med | accept | | Activation waits until every client reports idle |

### Memory, workers, offline

| # | Finding | Sources | Sev | Verdict | Reason | Plan change (v1.1) |
|---|---|---|---|---|---|---|
| T23 | 16 MP probe unsafe, proves nothing about peak memory | G12, A19, C14, C15 | high | accept | Jetsam watches process memory | Probe **cut**; 12 MP per canvas on WebKit/unknown; budget is bytes per job |
| T24 | Pixel caps do not bound the working set | C14 | high | accept | _checked_ `enhance.ts` float planes (~20 B/px) | F4 counts scratch buffers |
| T25 | `AbortSignal` cannot interrupt a synchronous worker loop | C13 | high | accept | | Cancel = terminate and recreate the worker |
| T26 | PhotosScreen decodes unbounded on the main thread; 4096² = 16.8 MP | A10 | crit | accept | _checked_ `MAX_SIDE = 4096`, direct `OffscreenCanvas` | Hotfix H6: pixel cap |
| T27 | HEIC not probed; 48 MP HEIC decodes full size | A10 | high | accept | _checked_ no `ftyp`/`ispe` parsing | P2 IMP: parse `ispe`/`irot`; cap when the probe fails |
| T28 | Lazy ML breaks offline-after-first-visit; CSP lacks wasm token; `globPatterns` already precaches lazy JS | G9, C16, A20 | high | accept | _checked_ `vite.config.ts:77-78` | Classical first; any model precached with the shell or downloaded explicitly |
| T29 | Worker CSP only from `<meta>` (not inherited); `isEvalSupported` unset | A21, C36 | high | accept | _checked_ `public/_headers`, `raster.ts:20-23` | Hotfix H4 |
| T30 | Two-worker pool unjustified | C12 | med | accept | | One worker + priority queue |
| T31 | Desktop Playwright WebKit ≠ iOS Safari | A38, C9 | med | accept | | Real-device checklist before every phase tag |

### Evaluation and metrics

| # | Finding | Sources | Sev | Verdict | Reason | Plan change (v1.1) |
|---|---|---|---|---|---|---|
| T32 | Same corpus tunes and tests; 30 scans from one owner prove nothing broad | G7, A16, C6 | high | accept | 29/30 has a 95 % CI of ~83–99 % | Dev/holdout split by device and session, CIs, ≥ 3 capture devices before broad claims |
| T33 | Node decoding differs from WebKit | G18, A17, C8 | high | accept | | Eval runs inside Playwright through the real decode path; ADR-0002 gone |
| T34 | No scoring protocol | C7 | high | accept | | §7 defines matching, denominators, duplicates, negatives |
| T35 | Label schema covers only card corners | A15 | high | accept | | Each phase adds its own label mode when it starts |
| T36 | `/dev/label` disk writes need unsafe middleware | A39 | med | accept | | File input in, `labels.json` download out; dev build only |
| T37 | No negative cases | A43 | low | accept | | False cards on blank/text pages must be 0 |
| T38 | Performance goals not reproducible | C9 | high | accept | | Named devices, cold/warm, p50/p95, repeated runs |
| T39 | Synthetic data shares the detector's assumptions | C8 | high | partial | Kept as a regression guard, never as proof | Stated in F1 |

### Scan, capture, enhancement, faces

| # | Finding | Sources | Sev | Verdict | Reason | Plan change (v1.1) |
|---|---|---|---|---|---|---|
| T40 | cards@2 ships before manual correction | G10, A14 | high | accept | Own rule §1.3 | Quad editor in P1, before cards@2 |
| T41 | White-on-white diagnosed but Stage A unchanged | G11, A13 | high | accept | | Lid-illumination model, adaptive threshold, gap linking |
| T42 | Laminated cards: two parallel edges; strongest gradient may be inner border | G11, A24 | high | accept | | Inner/outer edge hypotheses tested against standard sizes |
| T43 | Inline handles on a 165 px tile unusable; drag-only fails WCAG 2.5.7 | A29, C19 | med | accept | | Full-screen zoomable editor shared with DOCSCAN, tap-to-place + step buttons |
| T44 | Defect split cannot separate overlaps; text filter may untick real cards | A24, C18 | high | accept | | Overlap = stated limitation; text-like pieces flagged, never unticked |
| T45 | Orientation hint (U8) overfits | A16 | high | accept | | **Cut** |
| T46 | Physical size of loose images unknown | C4 | crit | accept | _checked_ `cardScan.ts:127-147` | Scale is an explicit known/assumed state; user can pick the page size |
| T47 | PDF native DPI ignores placement transforms | C17 | high | partial | Exact for scanner PDFs (one full-page image) | Exact only then; otherwise "estimated" |
| T48 | DOCSCAN contour detection fails on clutter; tilted aspect ≠ true aspect | G14, A24 | high | accept | | Line-segment quad hypotheses, rectified aspect, manual loupe guaranteed |
| T49 | `capture` is a hint; iOS may reload after the camera | G13, A22, C20 | high | partial | Frequency unmeasured; mitigation cheap | "Take photo" / "Choose photo"; persist the target slot first; test on device |
| T50 | Template choice can make a wrong document look right-sized | C21 | med | accept | | Labelled "fitted to the chosen template"; original kept |
| T51 | Illumination division and grey-world damage tinted cards and portraits | G17, A23, C25 | high | accept | | Illumination from outside the card only; WB only with real neutral paper; each step a toggle |
| T52 | QUAL/ENH coupling has no contract; no noise estimator | G28 | med | accept | | Typed `QualityMetrics`, MAD noise estimator |
| T53 | FACE background check flags hijabs; no rotation field for roll | A25 | high | accept | | Upper-corner patches only; roll baked into a new image, original kept; "hints" |
| T54 | Missing B&W copy and background whitening | A42 | med | accept | | ENH presets |
| T55 | dHash flags same-template cards as duplicates | A40 | med | accept | | dHash **cut** |

### Output, layout, printing

| # | Finding | Sources | Sev | Verdict | Reason | Plan change (v1.1) |
|---|---|---|---|---|---|---|
| T56 | A browser cannot force "Actual size"; N2 over-promises | C1 | crit | accept | `window.print()` opens the OS dialog | N2 narrowed: exact PDF geometry + printed 100 mm check box + ruler verification |
| T57 | Manual-duplex printers cannot use interleaved PDFs via AirPrint | A18 | high | accept | _checked_ `export.ts:41-47` interleaves | P1 OUT-DUPLEX: Fronts PDF + Backs PDF + flip guide |
| T58 | "Split and concatenate" PDFs is invalid | G4, A5, C30 | crit | accept | | Measure first; over budget → multi-part PDFs in a streamed ZIP |
| T59 | PNG page export cannot reach 600 dpi under 12 MP | G20, C31 | high | accept | 34.8 MP per A4 page | Format-specific contract; effective dpi reported |
| T61 | Mixed-rotation packing breaks straight cuts and crops artwork | G21, A6, C28 | high | accept | _checked_ no slot rotation | Optimiser **cut** |
| T62 | Bleed and 1 mm margin contradict exact size | A6, C29 | high | accept | `bleedMM` forced 0 by design | **Cut** |
| T63 | PVC card-printer mode invites forgery claims | G5 | crit | accept | Also YAGNI | **Cut**, with "trim rounded corners" |
| T64 | iOS Ready sheet = three buttons, same share sheet; `zipSync` buffers all | A35 | med | accept | _checked_ `capabilities.ts:47-59` | iOS: one button + hint; streamed ZIP |
| T65 | iPadOS Mac user agent may break iframe print | G27 | med | verify | `capabilities.ts` detection not yet read | P1 check `maxTouchPoints`; fix if wrong |
| T66 | Printer tips absent in AirPrint; OS guides missing | A42, G29 | med | accept | | Print guides per OS |
| T67 | Edge-density safe-area rule fires on every ID | A41, C27 | med | accept | | Limited to overlays and user zoom/pan |
| T68 | Custom printer breaks closed `PrinterProfileId` in 6 modules | A32 | med | accept | | First-class `custom` profile with build steps; P2 |
| T69 | Scanner colour curve measures the scanner | G8, A27, C26 | high | accept | | Visual print-and-pick strip |
| T70 | XLSX parser misses inlineStr, date serials, rels, bombs | G32, A28, C40 | med | accept | | XLSX **cut**; paste TSV from Excel/Sheets |

### Code facts, process, product boundary

| # | Finding | Sources | Sev | Verdict | Reason | Plan change (v1.1) |
|---|---|---|---|---|---|---|
| T60 | Wrong facts: no card rotation; swap/duplicate have no UI; Documents crop exists; Documents hidden from Home; 22 profiles; size-cap constant dead | A26, C37 | high | accept | _checked_ `cardImagePlacement.ts`, `editorState.ts:212-240`, `HomeScreen.tsx:8`, `constants.ts` | §2 audited fact table; EDIT gains quarter turns and wires swap/duplicate |
| T71 | External links contradict N1 as written | C39 | high | partial | User-tapped navigation is not app traffic; official references help users | N1 reworded |
| T72 | Scope too big; F2 library upfront; no kill criteria; F6 toggle; 20 % re-review loophole | G30, A34, A38, C10–C12, C41 | med | accept | | F2 dropped; F6 = version tags; timebox + kill rule; re-review on any critical redesign; phase gates |
| T73 | No PII-free diagnostics; no low-end Android | G29 | med | accept | | Diagnostic report in P0; Android in checklist |
| T74 | Intended-use boundary missing | C43, G5 | med | accept | | N8 |
| T75 | Names leak through file names and PDF metadata | C38, G31 | med | partial | File names are the user's own choice: keep | Generic PDF metadata title; journal/logs use ids (verify journal) |
| T76 | "Verified" includes unseen test claims | C42 | med | accept | | §2 wording |
| T77 | Arabic text PNG clips swashes; long tokens dropped; Eastern digits possible | A36 | med | accept | _checked_ `canvasOps.ts:304` advance width only | P4 UX |
| T78 | PrivacyShield paints late for the iOS switcher | G22, A33 | med | accept | | Synchronous DOM class; honest UI wording |
| T79 | Documents preview rebuilds the whole PDF per edit | A30 | med | accept | | P4: render visible page only |
| T80 | Restore holds up to 1.5 GiB in RAM | A3, C33 | high | accept | Same root as T16 | Restore streams entries; mobile cap |
| T81 | Scanner error "verified" at ±0.1–0.5 % | G1 | — | reject | No source given; the plan no longer depends on scanner scale (T03) | none |
