# Roadmap status

Source of truth for item state. Plan: [plan.md](plan.md) (v1.0). Triage: [review-log.md](review-log.md).
States: `proposed → accepted → in-progress → done`, or `rejected` / `deferred` (with reason).
Only one item is `in-progress` at a time.

| ID | Title | Phase | State | Commits | Metric before → after | Notes |
|---|---|---|---|---|---|---|
| F1 | Evaluation harness + corpora + labelling page | P0 | proposed | | | waits for red-team review |
| F2 | Vision core `src/domain/vision/` | P0 | proposed | | | |
| F3 | Worker scheduler (cancel, progress, priority) | P0 | proposed | | | |
| F4 | One pixel budget (12 vs 16 MP fix) | P0 | proposed | | | |
| F5 | ADR-0003 on-device ML runtime gate | P0 | proposed | | | |
| F6 | Engine versions + one-release fallback | P0 | proposed | | | |
| F7 | Contracts / ADR hygiene | P0 | proposed | | | |
| CAL-2 | Fiducial sheet v2 + frame@2 | P1 | proposed | | | |
| VER-2 | Verification on fiducials + history | P1 | proposed | | | |
| SCAN-2 | cards@2 sub-pixel quad, Lanczos, density, decode-once | P1 | proposed | | | |
| DUPLEX-2 | Full affine per printer (migration) | P1 | proposed | | | |
| DOCSCAN | Camera document scanner | P2 | proposed | | | |
| IMP-2 | Import: dHash, format choice, HEIC message, progress | P2 | proposed | | | |
| QUAL-2 | quality@2 tile map, glare, blur width | P2 | proposed | | | |
| ENH-2 | enhance@2 adaptive steps | P2 | proposed | | | |
| SCAN-3 | Manual box edit, smarter split, text-piece filter | P2 | proposed | | | |
| FACE-2 | Face detection + framing + hints | P3 | proposed | | | |
| COLOR | Tone curve per printer | P4 | proposed | | | |
| LAYOUT-2 | Capacity optimiser, card-printer mode, bleed | P4 | proposed | | | |
| PRE-2 | New preflight rules | P4 | proposed | | | |
| EXP-2 | Lossless/pass-through, streaming, report | P4 | proposed | | | |
| OUT-2 | Unified "Ready" sheet | P4 | proposed | | | |
| PRN-2 | Custom printer + measured printable area | P4 | proposed | | | |
| DATA-1..4 | Encrypted backup, eviction banner, blob GC, usage | P5 | proposed | | | |
| DATA-5 | At-rest encryption | P5 | proposed | | | needs ADR-0006 + owner yes |
| P6 | DOCS crop, BATCH xlsx, HOME, UX audit, SEC fuzz, visual regression | P6 | proposed | | | |
