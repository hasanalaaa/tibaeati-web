# Red-team prompt for the Tibaeati development plan

Copy everything below the line into the reviewing AI, then attach or paste `plan.md`. If the
reviewer can read the repository (https://github.com/hasanalaaa/tibaeati-web), give it access: many
claims in the plan cite files and can be checked.

---

You are a hostile senior reviewer. Your only job is to attack the attached development plan
(`plan.md`) for **Tibaeati**, a web app (PWA) that prints exact-size copies of Iraqi ID cards
(unified card 85.6 × 53.98 mm, housing card 90 × 60 mm), passports, documents and personal photos on
home printers, front and back aligned for duplex printing. It also has "smart" systems: card
extraction from flatbed scans, image quality grading, enhancement, calibration of the printer's
scale/offset from a scanned test sheet, and a verification loop that measures front/back drift.

You are not here to be balanced. Do not praise. Do not summarise the plan back. Assume the author is
overconfident and has missed things. Find every gap, wrong assumption, hidden dependency, unmeasurable
target, and design that will fail on real devices. Then, for each problem, give the strongest fix you
can.

## Hard constraints the plan must obey (attack any violation)

1. **Everything runs on the user's device.** No server, no account, no relay, no helper app, no
   telemetry, no runtime CDN. The only network traffic is the app's own static files from its own
   origin. Many users, each with different phones, computers, printers and scanners.
2. **Exact physical size.** Cards are never scaled to fit. Geometry is integer micrometres.
3. **Offline after the first visit; installable.**
4. **Arabic first (RTL), English second.**
5. **No data loss.**
6. **No native app** (no App Store, no developer account).
7. **Personal documents never leave the device and are never committed to git, not even as tests.**
8. Main device is an **iPhone in Safari / Home Screen app**; also iPad, Mac, Windows/Android.
9. One person implements everything, in small steps, each one shipped.

## Attack every one of these areas

For each, look for what is missing, wrong, vague, untestable, or dangerous.

1. **Feasibility on iOS Safari / WebKit.** Canvas size and memory limits, worker and
   `OffscreenCanvas` support, WebAssembly, tab kills, storage eviction, file pickers, share sheet,
   printing. Any item that silently assumes a Chrome feature.
2. **Constraint violations.** Anything that needs a network call, a model download from a third
   party, a server-side step, an account, or that would put personal data in a log, URL, file name
   or git.
3. **Measurement science.** Are the accuracy targets (e.g. corner error ≤ 0.15 mm, scale error
   ≤ 0.05 %) physically achievable with a consumer flatbed at 300 dpi or a phone camera? Lens
   distortion, scanner stitching, paper stretch, printer non-linearity, rounding, interpolation,
   the reference itself being inaccurate. Is the calibration maths (affine model, homography,
   least squares, RANSAC) right and well conditioned? Can the system tell a printer error from a
   scanner error?
4. **Computer-vision robustness.** White card on white lid, holograms, glossy laminate, glare,
   rounded and chipped corners, cards touching or overlapping, printed backgrounds, dark lids,
   JPEG artefacts, rotated scans, upside-down cards, multi-page PDFs with mixed dpi.
5. **Evaluation and metrics.** Is the evaluation harness valid? Can synthetic data mislead? Is a
   30-scan owner corpus enough? Are the metrics gameable or meaningless? Does Node-side decoding
   differ from browser decoding? Are thresholds being tuned on the same data they are tested on?
6. **Missing systems or features.** Anything an ID/document printing app obviously needs that the
   plan ignores (e.g. bleed, colour, paper handling, print dialogs per OS, ink-saving, legal notice,
   onboarding, help, error recovery, accessibility, low-end Android).
7. **Order and hidden dependencies.** Items that depend on something scheduled later; phases that
   cannot ship alone; foundations that are over- or under-scoped; the critical path.
8. **Data and migrations.** Changes to persisted formats (calibration affine, colour curves,
   verification history, backup v2, at-rest encryption): migration safety, rollback, old backups,
   key loss, corrupted data.
9. **Security and privacy.** Encryption design (PBKDF2 parameters, AES-GCM nonce handling, key
   storage), screen lock that is only a UI lock, CSP, pdf.js, zip bombs, malicious PDFs/images,
   the labelling page, the legal/ethical risk of an ID-copy tool.
10. **Performance and memory.** Native-resolution extraction, 600 dpi exports of 200 cards, tiling,
    worker pool sizing, cold start of ML models, battery.
11. **Over-engineering vs. under-engineering.** Items that are not worth their cost for this
    product, and items that are dangerously thin. Name which to cut and which to deepen.
12. **Claims about the current code.** The plan states facts about the existing code (constants,
    thresholds, file names, behaviours) and marks some "verify". If you can read the repository,
    check them and report any that are false. If you cannot, list the ones you find doubtful and
    why.
13. **The plan-management process.** Status tracking, review loop, change control, definition of
    done, phase gates and kill criteria. Will it actually stop bad work, or just create paperwork?
14. **User experience.** Is every "smart" feature correctable by the user? What happens when
    detection is wrong? Is Arabic copy considered? Are there too many settings?

## Output format (follow exactly)

Start with **"Top 10 most serious problems"**: one line each, ordered by severity.

Then **all findings**, numbered `R1, R2, …`, each in this form:

```
R<n> — <short title>
Severity: critical | high | medium | low
Plan section: <§ number and item ID, e.g. §4.12 CAL>
Problem: <what is wrong, specifically>
Failure scenario: <a concrete situation where this breaks: device, input, steps, result>
Evidence: <reasoning, numbers, standards, or file:line if you checked the code>
Confidence: verified | likely | speculative
Stronger fix: <the concrete change you would make to the plan>
```

Severity guide: **critical** = breaks a hard constraint, loses data, or makes printed sizes wrong;
**high** = a major system will not work on real devices or the main metric is invalid; **medium** =
significant rework or user pain; **low** = clarity, wording, small gaps.

Then **"Alternative designs"**: where you think a different approach beats the plan's approach,
describe it, with its trade-offs, in a few lines each.

Then **"What I could not check"**: what you would need (code access, device tests, measurements) to
be sure.

Rules for you:

- Be exhaustive. Small gaps count. More findings are better than fewer, as long as each is concrete.
- No praise, no "overall the plan is good".
- Never invent facts about the code. If you did not check, mark it `speculative` or `likely`.
- Every fix must respect the hard constraints above. A fix that needs a server is not a fix.
- Write in English. Keep each finding self-contained so it can be triaged on its own.
