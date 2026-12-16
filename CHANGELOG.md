# Changelog

## Unreleased (branch claude/upgrade-audit-1.9.3, not deployed)

- QA round 2: large multi-page scanned PDFs are read page by page with pauses; one malformed object no longer refuses the whole file; a 1600 dpi scan cut at 1200 keeps 1200 of detail; hostile PDFs (Form comment bombs, shared page trees) stop quickly; importing a project or a merge backup never overwrites files other projects use; a JPEG hiding its size past 512 KB is still probed; 14 Arabic strings corrected.
- QA pass: the lock screen can no longer be closed with Esc or Android back, and shortcuts, paste and drops do not reach the app behind it; wrong PINs wait after five tries. Long batch QR codes are refused with the row number instead of printing nothing. Filled PDF form fields now print. Desktop Print is allowed by the security policy. 1200 dpi artwork is written as JPEG and the size guard counts decoded pixels. CSV import in a mixed project keeps the other kind's cards. Image sizes imported while a project loads are kept.
- PDF export: choose up to 1200 DPI. Above 600, card artwork keeps its own resolution and is never enlarged; a very large 1200 DPI file stops with a clear message instead of crashing the tab. 600 and below are unchanged.
- Scanned file: an A4 PNG scanned above ~498 dpi keeps its own density for every cut card
  (an ID-1 from a 1200 dpi page comes out 4044 × 2550 px); the page is read a region at a time,
  never whole. Other files say why a card is below the file's density.
- Scanned file: a scanner PDF whose page image is over 50 MP (A4 at 1200 dpi) is read instead of
  drawing a blank page; pages that are not plainly one scan are refused with a message.
- Scanned file: tilted cards are cut at full density (they fell to ~880 dpi at 45°).
- Backup: a Replace restore no longer deletes projects this version cannot read; the backup date
  is recorded only once the file was saved or shared; one oversized file in a backup is refused
  while reading.
- Exported page images carry their real dpi.

## 1.9.3 — 2026-12-08

- Home no longer says "no measured calibration yet" for the Brother DCP-T720DW: its built-in
  profile (back alignment and colour) was measured on a real unit, so the status reads "Measured
  profile applied" until you run a calibration of your own on the device.

## 1.9.2 — 2026-12-08

- The old address (tibaeati.steam-game-vault.workers.dev) is switched off; the app lives only at
  https://tibaeati.pages.dev. The move notice is removed.

## 1.9.1 — 2026-12-08

- New short address: https://tibaeati.pages.dev. The old address keeps working and shows a notice:
  projects are stored per address, so save a backup there and restore it at the new one.

## 1.9.0 — 2026-12-08

- New look across the app ("press room": paper, ink, process blue) in light and dark. Home opens
  with a hero and a ruler, and every format is drawn to one shared millimetre scale on a ruler, so
  an A4 sheet, an ID-1 card and a 3 × 4 cm photo compare at their real relative size. Buttons,
  cards, sheets, dialogs, menus, fields, switches, the tab bar and onboarding are restyled.
- New app icon: two aligned cards (front and back) with «ط» and crop marks.
- Naming: official document names are replaced by their standard sizes. The modes are now
  "ID-1 card" (85.60 × 53.98 mm, ISO/IEC 7810), "90 × 60 card", "Both sizes" and "ID-3 booklet".
  Links to official document specimens are removed. Home shows a responsible-use note, and CSV
  batches say they are for your own designs. Saved projects and backups are unchanged.
- The disabled "Generate" button is now opaque instead of see-through over the cards.

## 1.8.3 — 2026-12-08

- Brother DCP-T720DW colour profile refined again from both printed check sheets. On paper, 1.8.2
  measured 4.0 dE94 on average against the original colours (9.2 unprofiled): greys 2.2, skin
  1.5, ColorChecker 1.9. This pass uses a finer printer model (it predicts a new print within
  1.2 dE94, about the scanner's own repeatability) and mostly evens out the greys.

## 1.8.2 — 2026-12-08

- Brother DCP-T720DW colour profile refined from a printed check sheet: 127 colours printed with
  and without the 1.8.1 profile were scanned and fed back into the printer model. On that sheet
  the 1.8.1 profile had already halved the colour error (9.2 to 4.7 dE94 on average; greys 8.3 to
  3.1, skin 6.5 to 2.3). This pass mainly fixes what was left in the greys: dark greys printed a
  little too dark and warm, mid-grey a little too dark.

## 1.8.1 — 2026-12-08

- Brother DCP-T720DW colour profile rebuilt with hue-true gamut mapping (Oklab): strong blues now
  stay blue instead of leaning purple, and bright greens and yellows keep their saturation
  instead of fading. Greys and skin tones are unchanged from 1.8.0.

## 1.8.0 — 2026-12-08

- Brother DCP-T720DW: images now go through a measured colour profile, built from 2320 colour
  patches printed one-sided on plain A4 at High quality and scanned at 1200 dpi. Untouched, this
  printer prints greys cyan-blue, blocks up the shadows and washes out the highlights; with the
  profile, colours the printer can reach print as the original (white stays paper, black stays
  the deepest black), and the ones it cannot reach are brought in smoothly. It replaces the
  default strip cell 4 from 1.7.1.
- The colour strip now fine-tunes on top of the profile instead of standing in for it. If you
  saved a strip choice before this version, press "Back to default" to see the profile alone.
- The profile is measured for High quality on plain paper; Normal quality or photo paper will
  look slightly different.

## 1.7.2 — 2026-12-08

- Brother DCP-T720DW: the back side now prints 0.8 mm right and 1.2 mm down by default, measured
  from two automatic two-sided sheets. Before, the back landed about that far up and to the left of
  the front. A calibration you saved for your printer still wins over this default.

## 1.7.1 — 2026-12-08

- Brother DCP-T720DW: prints use a measured colour correction by default (tone strip cell 4,
  neutral), taken from a 1200 dpi scan of a diagnostic sheet printed on plain A4. It lifts the
  mid-tones and shadows this printer prints too dark. Picking a cell on the strip replaces it;
  "Back to default" returns to it.

## 1.7.0 — 2026-12-05

Output and polish (plan v1.1, phase P4).

- Backups can be encrypted with a passphrase (Settings → Backup). Without the passphrase the file
  cannot be opened, and a forgotten passphrase cannot be recovered. Old plain backups still import.
  Restoring now reads the file twice in small steps instead of holding every image in memory.
- Documents and other IDs are back on the home screen. A camera scan finds the page edges, and any
  image page can be cropped and straightened from its four corners. The preview builds only the page
  you are looking at.
- Paste rows straight from Excel, Google Sheets or Numbers into a batch, see any row before
  generating, and get a list of rows with blank fields.
- New preflight checks with one-tap fixes: a picture in the wrong shape (rotate), the same picture on
  both sides, artwork moved past the cut, and text too close to the cut.
- Colour: print a one-page tone strip, pick the best-looking cell, and every later print on that
  printer and paper uses it.
- Privacy: the app is covered at once when you leave it, and locks itself after 1, 5 or 15 idle
  minutes (iOS may still keep a snapshot in rare cases).
- Exports: a JPEG that already fits its slot goes into the PDF untouched, PNG art stays lossless, the
  preview tells you the real PNG resolution, and the PDF title is always "Tibaeati".
- Arabic text in printed overlays keeps its marks inside the box, numbers use Latin digits, and every
  screen passes an accessibility audit in both languages and themes.
- Safer file opening: PDFs are opened with time and size limits, and damaged files are refused cleanly.

Not done yet: memory measurement on the oldest supported iPhone and splitting very large exports into
parts (both wait for the device check).

## 1.6.0 — 2026-12-05

Measurement (plan v1.1, phase P3).

- New calibration sheet: four dots and a small orientation dot on both pages, a 150 × 150 mm frame and
  0–15 mm rulers at every edge. Print it again before calibrating.
- Auto-calibration reads the dots against the paper's own edges, so the phone's distance and a slightly
  crooked photo do not matter (a photo tilted more than 10° is refused). It estimates both 150 mm lines,
  and you confirm them with a ruler before saving.
- Match verification takes two or more printed sheets, averages them, applies 75 % of the correction and
  proposes nothing when the drift is within the measuring noise. Each run is remembered per printer.
- Each printer can store the margins it cannot print (read off the edge rulers); the preview warns when a
  card reaches into them.
- Personal photos: the face is found on every browser, and the import gives advice about face size, a cut
  head, a busy background and side shadows.

## 1.5.0 — 2026-11-29

Capture (plan v1.1, phase P2).

- Scan a card with the camera: the app finds its edges in the photo, lets you fix them by tapping (or
  dragging) the corners, and flattens it to the chosen card size at 300 or 600 dpi. The photo as taken is
  one Undo away. If the camera reloads the page, the editor offers to take the photo again for the same side.
- "Enhance" says what is wrong with a picture (blurry, glare, too dark, uneven light, noisy, JPEG blocks)
  and how to fix it, and each step is a switch: levels, sharpen, reduce noise, plus a black-and-white copy
  and a whiten-background preset. Nothing is saved until you keep the result.
- A picked scan holding one card with margin around it is offered cropped to the card.
- Pages of an imported PDF are stored as JPEG when they are photos and as PNG when they are flat art, with
  their resolution kept.
- Printers not in the list can use a custom profile; a printer can be marked as printing two-sided by hand,
  and the preview then puts the fronts and backs files first.

## 1.4.0 — 2026-11-29

Daily friction (plan v1.1, phase P1).

- Printers without automatic two-sided printing: the preview gives a fronts PDF and a backs PDF (backs
  optionally in reverse order) with step-by-step instructions to flip the stack.
- On iPhone and iPad as a Home Screen app the preview shows one "Save / Print / Share" button that opens the
  share sheet (Print is in it); a guide explains how to print at actual size on each system. Mac Safari is no
  longer mistaken for an iPad.
- Calibration refuses a sheet printed scaled (for example "fit to page") instead of building the error into
  the printer, and asks which paper is in the printer, so Letter users calibrate and verify correctly.
- Each card side can be turned a quarter at a time; front and back can be swapped and a card duplicated from
  its menu.
- Scanned file: tap a page to fix detection by hand: move a corner (tap it, then tap its new spot, drag it
  with a magnifier, or nudge it with the arrows), add a box for a card that was missed or overlaps another,
  delete a piece that is not a card. A box you drew is cut exactly as drawn.
- Card detection (cards@2) finds cards on grainy scans and under uneven lamp light, ignores dust stuck to a
  card's edge and places edges about three times more precisely (synthetic test set: 72 of 72 cards, up from
  65; corner error p95 0.65 mm, down from 2.3 mm).
- A scanned image that states its resolution is measured by it; when it does not, the page is taken as A4
  wide and the app says so, with a choice of A4 or Letter.
- Tilted cards are straightened with a sharper filter (Lanczos-3), the same in every browser; each scanned
  image is decoded once, upright, before cutting.

## 1.3.0 — 2026-11-29

Safety and a measuring stick (plan v1.1, phase P0).

- Data saved by a newer version of the app is never overwritten: the app says so and asks to update. A
  backup from a newer version is refused instead of half-restored.
- Home reminds you to save a backup when the browser may delete your data (not installed, or storage not
  marked persistent) and the last backup is old; Settings shows the space each project uses.
- Images no project uses any more are cleaned up after 7 days, never while a project is open.
- An app update waits until no open tab has unsaved edits or a running export.
- Settings has a diagnostic report to copy: version, browser, storage and recent error codes, with no
  names, images or project content.
- Every image job stays within one memory budget, so large photos and scans no longer exceed the iPhone
  canvas limit; leaving a preview or export stops its work at once instead of finishing in the background.
- Card extraction is measured on every change against a fixed set of synthetic scans (for developers:
  `npm run eval`, baseline in docs/roadmap/eval-baseline.md).

## 1.2.1 — 2026-11-29

Fixes from the first red-team review (plan v1.1, phase H).

- Restoring a backup with images works again in every browser (it stopped half-way before).
- A save that fails no longer stops later saves: it retries, the editor says "Not saved", closing the tab
  asks first, and a save lost while leaving the editor shows a message.
- A printer calibration measured later now reaches saved projects; a project whose values were edited by
  hand keeps them and offers "Use the printer's new calibration".
- A full device says so ("storage is full") instead of a generic error, and an import that runs out of space
  keeps nothing half-done.
- Images larger than 8000 px are stored at 8000 px; personal photos are capped at 12 MP.
- One 2-page duplex scan PDF fills both front and back in verification.
- The security policy is sent as an HTTP header, so background workers obey it too.

## 1.2.0 — 2026-11-29

- New section "Scanned file": pick a scanned PDF (or images) with any number of cards on the glass; every
  card is found, straightened and cut out at the scan's own resolution (native dpi read from the PDF).
  Standard cards are cut at their exact size. Fronts and backs scanned on alternating pages are paired by
  position (turned sideways or top over bottom). Each card saves as PNG (lossless, dpi written in), JPEG or
  an actual-size PDF; "Save all" zips them; "Create a print project" builds a unified, housing or mixed
  project from them. Everything runs on the device.
- Card and passport pickers accept PDFs: each page becomes a lossless image at its native resolution.

## 1.1.0 — 2026-11-29

- Verification and auto-calibration accept a scan saved as PDF by the printer's own app (rendered on the
  device at 300 dpi). Everything stays on the device; no helper, relay or account.
- Library: sort projects by newest, oldest or name.
- Home shows the five core modes; saved document projects still open from the library.

## 1.0.0 — 2026-11-28

First complete release of the web app (rebuild of the iOS app as an offline PWA).

- First-visit install screen with real progress; the service worker precaches every file and takes over the
  page, so the whole app works offline from the first visit.
- Hosting on Cloudflare (static files only, long-cache headers, clickjacking protection).
- Card editor (unified, housing, mixed), personal photos, passports and documents (images + PDF).
- Preview with page inspector and duplex overlay; PDF/PNG export and printing at 100 %.
- CSV batch import with variable text and QR on the back.
- Image quality grading, enhancement sheet, non-blocking quality warning.
- Saved printers, manual calibration, auto-calibration wizard, scan-based match verification.
- Onboarding, home dashboard, app lock (WebAuthn or PIN), privacy cover.
- Backup and restore (the app lock stays with the device and is never exported).
- Code-split screens: first paint loads ~80 KB gzipped of JavaScript.

Fixed: preview could crash on WebKit when switching projects (closed thumbnails were drawn).
