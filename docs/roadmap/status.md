# Roadmap status

Source of truth for item state. Plan: [plan.md](plan.md) (v1.1). Triage: [review-log.md](review-log.md).
States: `proposed → accepted → in-progress → done`, or `rejected` / `deferred` / `killed` (with reason).
Only one item is `in-progress` at a time. The owner accepted v1.1 on 2026-11-29 ("start working now"); phase H shipped as 1.2.1, P0 as 1.3.0, P1 as 1.4.0, P2 as 1.5.0, P3 as 1.6.0 (owner tasks left: print the new calibration sheet on 2 printers and measure with a steel ruler (§5.12 proof); label 20 scans for the holdout; label card photos to tune quality@2 and measure DOCSCAN acceptance).

| ID | Title | Phase | State | Commits | Baseline → result | Notes |
|---|---|---|---|---|---|---|
| H1 | Restore inside a transaction (reproduce, then fix) | H | done | 80a0700 | Restore failed in both browsers (PrematureCommitError) → passes; e2e h1 | T15 |
| H2 | Visible save status, no swallowed save errors | H | done | f8c3ca0 | One failed save stopped all later saves → retries; unit tests | T13 |
| H3 | Printer calibration reaches existing projects | H | done | 71d9874 | New calibration ignored by saved projects → applied unless hand-edited; unit tests | T09 |
| H4 | CSP as HTTP header; pdf.js `isEvalSupported: false` | H | done | 77eac98 | CSP only in meta → HTTP header; isEvalSupported not in pdfjs 6, dropped | T29 |
| H5 | Page choice for 2-page scan PDFs | H | done | 6cf733b | Back tile read page 1 → page 2; e2e s9 | T08 |
| H6 | Pixel cap for personal photos | H | done | 3cb828a | Unbounded portrait canvas → 12 MP cap; HEIC probe | T26 |
| H7 | Storage-full error + roll back failed import | H | done | bb989f5 | Generic error, orphan blobs → storageFull + batch rollback; e2e h7 | T20 |
| H8 | Enforce (or delete) stored image dimension cap | H | done | bb989f5 | Dead constant → enforced at import; e2e h7 | T60 |
| F7 | kv migrations + backup version policy | P0 | done | 758d91f | A newer kv record was overwritten with defaults → refused with a banner; newer backups refused; unit tests | T14, T19 |
| DATA-2 | Eviction banner + backup reminder | P0 | done | 9d4bab5 | No eviction warning → banner when not installed or not persisted, after 14 days or 5 projects; unit tests | T12, T21 |
| DATA-3 | Safe blob GC (orphanedAt, Web Locks) | P0 | done | 3ebb0e3 | Orphaned blobs kept forever → swept after 7 days, never while an editor holds the lock; unit tests | T18 |
| DATA-4 | Storage usage per project | P0 | done | 9d4bab5 | Total only → space per project in Settings | |
| PWA-UPD | Update waits for idle clients | P0 | done | 66ba693 | Update reloaded busy tabs → waits until no tab has unsaved edits or a running export; unit tests | T22 |
| DIAG | PII-free diagnostic report | P0 | done | 9d4bab5, 3ebb0e3 | None → copyable report (version, browser, storage, last 10 error codes, no names or images); unit tests | T73 |
| F4 | Byte budget per job | P0 | done | 44d0a43, f0cadf0 | Canvases up to 24–48 MP (over the iOS limit) → one 12 MP / 256 MiB budget; unit tests | T23, T24 |
| F3 | Scheduler: priority lanes, cancel = terminate | P0 | done | fe43ef4 | Cancel only dropped results → bulk/interactive lanes, cancel terminates the worker job; unit + e2e f3 | T25, T30 |
| F1 | Playwright eval runner, corpora, `/dev/label`, cards@1 baseline | P0 | done | eb3abe7 | No measurement → synthetic recall 65/72 (Chromium), 64/72 (WebKit), 0 false pieces on negatives; see eval-baseline.md | T32–T39 |
| OUT-DUPLEX | Fronts PDF + Backs PDF + flip guide | P1 | done | 02efa61 | Printers without duplex had no path → fronts PDF + backs PDF (optional reverse order) with steps; unit + e2e p1-out | T57 |
| OUT-READY | Ready sheet (iOS-aware) + per-OS print guides + iPadOS check | P1 | done | 02efa61 | Print button that cannot work in the iOS Home Screen app; Mac Safari counted as iOS → one Save/Print/Share button there, touch required for iOS; per-OS actual-size guide; e2e p1-out | T64–T66 |
| CAL-FIT | Refuse scale beyond ±2 % (fit to page) | P1 | done | 17adc70 | A fit-to-page print was calibrated in as +3 % → refused with "print at 100 %"; unit + e2e s5 | T05 |
| CAL-PAPER | Thread paper size into solver and pipeline | P1 | done | 2fc2385 | A4 hard-coded → the chosen paper reaches the sheet PDF, solver and verification; Letter e2e s5 | T08 |
| EDIT-TURNS | Quarter-turn rotation + swap/duplicate UI | P1 | done | dbc42f0 | No rotation → quarter turns per side (schema field, default 0) + swap and duplicate in the card menu; unit + e2e p1-turns | T60 |
| SCAN-EDITOR | Full-screen quad editor (shared with DOCSCAN) | P1 | done | 71429b4 | No manual correction → tap-only editor (select, tap corner then spot, arrows), drag with loupe, add/delete box, cut as drawn; e2e p1-scan-editor | T40, T43 |
| SCAN-2 | cards@2: Stage A, Stage B, scale state, decode once, Lanczos | P1 | done | 3e2ac60, f952d59 | Synthetic recall 65/72 → 72/72 (both browsers), false pieces 3 → 0, corner p95 2.32 → 0.65 mm; density read, assumed scale shown; one decode per page; Lanczos-3 deskew. Stage B at overview resolution only (laminate pouch still measured with the pouch); owner holdout pending | T41, T42, T46, T47 |
| DOCSCAN | Camera document scanner | P2 | done | da71771 | Camera photo kept as taken → card outlined automatically (gradient-oriented Hough lines scored by edge support and rectified aspect), confirmed tap-only in the shared quad editor, flattened to the template at 300/600 dpi (Lanczos-3); target side survives a reload; synthetic tilts 0–0.7 rad found within 3.6 px of 512; unit + e2e p2-import. Not done: illumination from outside the quad (§5.5-5), tiled warp (one pass ≤ 2022 × 1275 is within budget); acceptance rate on the owner holdout pending (kill rule §5.5) | T48–T50 |
| IMP-2 | HEIC probe, density, PDF page storage | P2 | done | e85a543 | Every PDF page stored as PNG → photographic pages as JPEG q0.95, flat pages as PNG, dpi written in both; HEIC probe (H6) and density (SCAN-2) shipped earlier; e2e p2-import | T27 |
| QUAL-2 | quality@2 metrics contract | P2 | done | 2cdc3d6 | A bare grade → physical metrics (edge width mm, noise, glare, exposure, uneven light, JPEG blocks) with reasons and fixes. Thresholds provisional (synthetic cases): re-tune on labelled photos | T52 |
| ENH-2 | enhance@2 toggles + B&W preset | P2 | done | 2cdc3d6 | One fixed filter → levels (no channel clipped), sharpen, denoise as toggles chosen from quality@2, B&W and whiten presets, nothing written until kept; unit + e2e p2-import | T51, T54 |
| EDIT-CROP | Crop to the card on import | P2 | done | 6000015 | A scan of the glass went in whole → one standard-size card at known scale is offered cropped (snapped size); e2e p2-import | |
| PRN-2 | Custom profile + manual-duplex flag | P2 | done | 56801ca | No profile for unlisted printers, duplex flow chosen by hand → 'custom' profile, per-printer manual-duplex switch that puts the fronts/backs flow first; unit + e2e p1-out | T68 |
| CAL-2 | Calibration measurement model (paper frame + ruler) | P3 | done | 0df0ec9 | Frame bounding box in a whole-photo-is-page frame → 4 dots + orientation dot on both pages, 150 × 150 mm frame, edge rulers; paper outline found and refined to sub-pixel in the photo, tilt > 10° refused, dots located in paper mm (flatbed: whole image as page); wizard pre-fills both 150 mm line lengths from the photo for the user to confirm with a ruler, scale = 150 / reading, offsets kept (D11). Synthetic: dots within 0.25 mm at 3–8° tilt and upside down, 0.15 mm flatbed; unit + e2e s9. Real-print uncertainty budget pending (owner) | T01, T03, T04 |
| VER-2 | Drift in paper frame, multi-sheet, deadband | P3 | done | 0df0ec9 | One photo pair vs nominal frame → back − mirrored front per sheet (per-axis fit, RMS gate 0.5 mm, scaled-print gate), ≥ 2 sheets averaged, 75 % applied, deadband max(0.3 mm, 2 × spread), per-printer history (engine ver-2); reprint closes the loop exactly in unit tests; e2e s9 (photo + duplex PDF) | T02, T06, T07 |
| PRN-AREA | Measured printable area | P3 | done | aa1e8b2 | No notion of unprintable margins → per-printer top/right/bottom/left read off the edge rulers, preview preflight warns when a card's trim box reaches into them; unit + e2e s5. Editor preflight does not read them yet | |
| FACE-2 | Classical face hints | P3 | done | 75f91e3 | Framing only where FaceDetector exists → skin-blob face (YCbCr) everywhere, hints for face size, head cut, busy background (upper corners only), side shadow; unit + e2e s6. Not done: eye-line roll (needs landmarks; no model per F5) | T53 |
| EXP-2 | Measure memory; multi-part; lossless; format contract | P4 | proposed | | | T58, T59 |
| COLOR | Visual print-and-pick strip | P4 | proposed | | | T69 |
| PRE-2 | Overlay-based preflight rules | P4 | proposed | | | T67 |
| BATCH-2 | Paste from Excel/Sheets | P4 | proposed | | | T70 |
| DATA-1 | Chunked encrypted backup + streaming restore | P4 | proposed | | | T16, T80 |
| DOCS-2 | Documents preview + crop (if mode kept) | P4 | proposed | | | T79 |
| LOCK-2 | Synchronous privacy cover, idle lock | P4 | proposed | | | T78 |
| UX-2 | Arabic text bounds, Latin digits, axe audit | P4 | proposed | | | T77 |
| SEC-2 | Fuzzing, PDF bounds, journal ids | P4 | proposed | | | T75 |
| DATA-5 | At-rest encryption | — | rejected | | | T17 |
| CUTS | PVC mode, bleed, rotation packing, U8, dHash, XLSX, scanner colour curve, 6-DOF affine, F2 upfront, 16 MP probe, 2 workers, engine switch, edge-density rule | — | rejected | | | see review-log |
