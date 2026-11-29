# Changelog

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
