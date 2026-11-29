# Changelog

## 1.1.0 — 2026-11-29

- Scan from the printer: link the printer's network scanner once in Settings (a small helper runs on a
  computer at home), then "Scan from printer" fills the verification and auto-calibration photos.
  Scans pass through a Cloudflare relay in memory only. Only this feature needs internet.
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
