# omr-tool: context and handoff notes

Read this first. It captures decisions made in the first working session
(2026-11-30) so work can continue on any machine.

## Why this exists

The school board banned Zipgrade (after 10+ years of use). No official reason,
but the suspected cause is PII: Zipgrade stores an image of each student's
handwritten name on its servers. Scantron is not an option: per-question
item analysis is essential (spot unclear questions, accept unintended correct
answers, find what to re-teach).

## Hard constraints

- **Browser-only, all data on the device.** No backend, no cloud, no
  analytics, no external APIs. This is the whole argument for board approval.
  Keep the CSP `connect-src 'none'` in `index.html`.
- Runs on board-owned devices: Mac laptops (Chrome) and iPads (Safari). On a
  Mac, an iPhone/iPad can act as the webcam via Continuity Camera (needs
  macOS 13+). Colleagues on Windows PCs: built-in webcam, document camera, or
  Windows 11 Android phone-as-webcam all appear as normal cameras.
- **No build step.** Plain ES modules, served statically. Node was not
  installed on the first machine. Run with
  `python3 -m http.server 8765 --bind 127.0.0.1` and open http://127.0.0.1:8765/
- Storage plan: IndexedDB (not localStorage; images exceed its ~5 MB cap).
  Call `navigator.storage.persist()`; Safari can evict site data after 7 days
  unused unless installed to the home screen. User-initiated backup/CSV export
  is required since there's no other copy.
- Test fixtures must use **fake names only**. Never commit real student data.

## Features required (parity with Zipgrade)

1. Custom sheets: 1–100 Qs, 2–5 choices (A–E, A–D, A–C, T/F, A/B), optional
   version bubbles (A–D), optional name box. **Done** (sheet builder).
2. Scan: live camera with auto-capture when the 4 fiducials are found and
   steady; also still image import. PDF (copier scan) import is lower
   priority, roadmap only.
3. Name crop: save the image of the name box per paper, shown in results list.
4. Review/override: rectified sheet with green/red rings; tap to change answers.
5. Answer key: manual entry or scan a key sheet; multiple versions; per-question
   points; multiple accepted answers; re-grade instantly on key change.
6. Item analysis: % correct, response frequency per choice, discrimination
   (upper 27% vs lower 27%, comparable to Zipgrade's "DF"), points.
7. Stats: min, max, mean, median, std dev (score and percent).

## Code map

- `src/layout.js`: sheet geometry in mm, shared by printing and (future)
  scanning. Fiducials: 4 corner squares, top-left one hollow ("ring") for
  orientation. Rows grouped in fives. **Printed sheets are frozen**: if any
  geometry constant changes, bump `LAYOUT_VERSION` and keep the old geometry
  so stored quizzes keep reading old printouts. Footer prints e.g. `25Q · ABCDE · L1`.
- `src/render-svg.js`: layout to SVG; optional filled key (answer-key cards);
  `parseKey()` accepts `CBDA…` or `1C 2B…`, `-` = blank.
- `src/builder.js` + `index.html` + `styles.css`: the sheet builder. Settings
  round-trip through URL params (`title, q, c, cols, v, name`).
- `samples/`: a downloaded sheet SVG (16Q TEJ1O) used for the Typst test page.

## The user's assessments repo

`~/Documents/Code/Computer-Science-Technology-Assessment` (on the first
machine): Typst sources. Cards are embedded as images, e.g.
`#image("../assets/zipgrade_25.png", height: 120mm)`, sometimes at the bottom
of a content page, so the scanner must tolerate scale and surrounding content.
SVG export from the builder drops in directly (verified with typst 0.14).

## Next step: step 2, reading still photos

Plan: OpenCV.js (vendored locally, no CDN) → find the 4 fiducial squares
(filled quads; the ring one sets orientation) → homography to layout mm →
sample mean darkness inside each bubble relative to the sheet's own blank
bubbles → decide filled / blank / multiple / ambiguous (flag for review).
Refine each bubble position locally to absorb paper curl.

The user is printing and filling a test set; photos go in `test-photos/`
(JPEG, not HEIC). Expected answers are implied by the fill patterns:

| Sheet | Config | Fill |
|---|---|---|
| s1 | 25Q A–E, ver A–B | cycle A,B,C,D,E…; dark pencil; version A |
| s2 | 25Q A–E, ver A–B | cycle E,D,C,B,A…; pen Q1–12, light pencil Q13–25; some sloppy fills/check marks; version B |
| s3 | 25Q A–E, ver A–B | cycle A–E except: Q3, Q7 blank; Q5 A+C double; Q10 B erased, E filled; Q14 X'd out then another filled; stray line + doodle; version blank (exceptions also written on back) |
| s4 | 50Q A–E, ver A–D | cycle A–E; version C |
| s5 | 10Q T/F | T,F,T,F… |
| s6 | 16Q embedded in a Typst quiz page at height 120mm | TEJ1O key: C B D A C D C E B B E A C D A B |

Photo conditions per sheet: flat/top-down, angled 20–30°, uneven lighting or
shadow, rotated 180° (and one sideways). Names like `s3-angle.jpg`.

## Roadmap

1. ~~Sheet builder~~
2. Read still photos (above)
3. Quizzes + keys + grading + review/override, IndexedDB storage
4. Item analysis + stats
5. Live camera capture, PWA/offline install, backup/export
6. (Later) Multi-page PDF import for copier scans
