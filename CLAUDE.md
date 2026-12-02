# omr-tool: context and handoff notes

Read this first. It captures decisions made in working sessions
(2026-11-30: sheet builder; 2026-12-01: photo reader) so work can continue
on any machine.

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
  so stored quizzes keep reading old printouts. Footer prints e.g. `25Q · ABCDE`.
- `src/render-svg.js`: layout to SVG; optional filled key (answer-key cards);
  `parseKey()` accepts `CBDA…` or `1C 2B…`, `-` = blank.
- `src/builder.js` + `index.html` + `styles.css`: the sheet builder. Settings
  round-trip through URL params (`title, q, c, cols, v, name`).
- **Layout L2 (current, 2026-12-01)**: title row always reserved (title is
  cosmetic) and a 24-cell **sheet-ID strip** between the bottom fiducials
  (`src/sheet-id.js`: questions, choices, columns, versions, name box, layout
  version, CRC-5). Cells sit at fixed *fractions* of the BL–BR distance, so
  the scanner reads them via a unit-square homography before knowing the
  card size. Footer text moved below the strip. **L1 (no strip) was dropped
  entirely on 2026-12-01** at the user's request: only L2 exists; the
  scanner always identifies from the strip (no settings fallback).
- `src/params.js`: sheet settings <-> URL query, shared by builder and scanner.
- `src/scan/`: the photo reader. DOM-free (RGBA in, result out) so it can
  move to a worker / live camera loop later. Plain JS, **no OpenCV** (the
  first plan said OpenCV.js; switched for size, CSP, which would need
  `'wasm-unsafe-eval'` for WASM, and auditability. The user agreed to keep
  plain JS for now and benchmark against OpenCV.js later; only `fiducials.js`
  would change).
  - `fiducials.js`: adaptive threshold → blobs → square-shaped candidates →
    pick TL (hollow) + 3 others using predicted distances → homography.
    Each candidate set is verified by `bubbleFit` (contrast of printed bubble
    outlines where the homography puts them). Correct sheets score 0.42–0.6,
    a wrong layout ~0.1; `MIN_FIT = 0.2`. This also rejects photos scanned
    with the wrong sheet settings.
  - `read.js`: per bubble, search ±1.2 mm for the printed outline, median-
    smooth the shifts over 16 mm (paper curl), then darkness inside r·0.68
    relative to the 80th-percentile paper just outside the bubble.
  - `classify.js`: normalise per sheet (blank = median of each question's
    lightest bubble; filled = 75th pct of each question's darkest), then
    `ok | blank | multiple | ambiguous`. Rule: **never confidently wrong**;
    doubtful → flag for review. Thresholds in `THRESHOLDS`.
  - `identify.js`: layout-free path: bottom-corner pairs with a strip-like
    line between them (perspective-corrected pre-check) → top corners →
    read strip (cells must be crisp) → computeLayout → verify. Fit bar
    scales with px/mm (`minFitIdentified`): a chance match on a busy 12 MP
    photo once scored 0.10. Orientation needs no check (strip only decodes
    along the bottom edge). Capped at `MAX_SETS` tries.
  - `index.js`: `scanImage(rgba)` → identify → measure → classify.
  - `rectify.js`: perspective-corrected crop (review view, name crop).
- **Quizzes (step 3)**: `src/store.js` (IndexedDB `omr-tool` v1: `quizzes`,
  `papers` indexed by quizId; `persist()`), `src/grade.js` (pure; grades are
  recomputed from stored answers, so key edits/overrides apply instantly;
  key[v][q] = list of accepted *responses* (sorted letter strings, shown with +):
  ['A','C'] = "A / C", ['AD'] = "A+D" (both needed), ['C','CD'] = "C / C+D";
  key editor letter buttons show/edit only the FIRST accepted response;
  student response = sorted marks; unkeyed question = unscored; points per
  question; `parseKeyText` handles "CBDA" and "1C 2AD 3B/D"), `src/photo.js` (file → pixels, JPEG).
  `quizzes.html` lists quizzes; builder's "Create quiz with this sheet"
  makes one. `quiz.html?id=` (+ `&paper=` / `&tab=key`): scan papers (any
  sheet with same choices and ≥ the quiz's questions), papers list (name
  crop from the stored straightened image, score, version, flags), review
  dialog (tap bubble = set/clear answer, tap version bubble), key editor
  (tap, paste, or scan a key sheet; its version bubble picks the key).
  Paper stores the straightened card JPEG (6 px/mm) + measured bubble mm.
- **Results (step 4)**: `src/analysis.js` (pure): `summarize` (n, min, max,
  mean, median, sample SD), `analyze(quiz, papers, version|null)` (per item
  % correct among keyed papers, discrimination = share correct in top 27%
  minus bottom 27% by percent, needs ≥5 papers; response counts incl.
  combos and blank). Quiz page Results tab: version filter, stat cards,
  item table (`needsLook` rows highlighted: <30% correct, or
  discrimination <0.10 unless ≥90% correct; collapsed "Interpreting these results" below), tap a response chip to accept it,
  tap an extra accepted one to undo (not the first = the key)
  (needs a specific version when there are several).
- **Export/backup (step 5a)**: `src/export.js`: `scoresCsv` (one row per
  paper: label, photo, version, score, %, to-check, responses with C+D),
  `itemAnalysisCsv` (All + per version), CSV cells formula-guarded;
  `makeBackup(quizIds|null)` → JSON `{app:'omr-tool', format:1, quizzes,
  papers (image as data URL)}`, `restoreBackup` puts by id (idempotent).
  Data URLs are decoded by hand (CSP blocks fetch). Quiz page header has
  export links; Quizzes page has Back up everything / Restore / last
  backup time (localStorage) / delete all.
- **Live camera (step 5b)**: `src/camera.js` `LiveScanner` (getUserMedia,
  camera picker remembered in localStorage, prefers phone/rear/doc cameras
  over FaceTime; frames ≤2048 px scanned in `src/scan/worker.js`); cycle
  search → steady (2 agreeing detections, <2% movement) → collect ≤2 s,
  keep frame with fewest unclear marks → capture + beep → wait until the
  sheet leaves (2 misses) or answers differ ≥15% (sheet swapped). Quiz page
  "Scan with camera…" dialog with overlay, status, last-paper strip,
  Capture now, auto-capture toggle. A paper with no version bubbled uses the
  only keyed version (`paperVersion`).
- **New quiz from answer key**: Quizzes page "Scan key…" / "Key photo…"
  reads an L2 key sheet's ID strip, creates the quiz with those settings,
  fills the bubbled version's key (`keyFromScan` in grade.js), opens the
  key tab with the title selected. `src/capture-dialog.js` = one-shot
  camera dialog (`captureSheet`). Test: `PAGE=newquiz-e2e tests/run.sh`.
- Camera requests ~1080p native (`resizeMode: none`, Chrome otherwise
  crops) and paces scans (200 ms searching, 500 ms waiting) for heat.
  Netlify deploy: `netlify.toml` (static, CSP/security headers, no-cache).
- UI: pages share a "OMR TOOL [Sheets | Quizzes]" mode bar; copy is terse
  (see memory). Dates are YYYY-MM-DD local (`src/dates.js`). README.md is
  the coworker-facing intro; screenshot `docs/sheet-builder.png`.
- `samples/`: a downloaded sheet SVG (16Q TEJ1O) used for the Typst test page.

## Testing the reader

No Node needed; tests run in the browser (or headless Chrome):

```
python3 tests/serve.py          # static server on 127.0.0.1:8765 + POST /results
tests/run.sh                    # t1–t5 photos vs tests/expected.js
tests/run.sh "only=t3&raw=1"    # per-bubble darkness/coverage numbers
tests/run.sh "scale=0.3"        # simulate a low-res camera
tests/run.sh "debug=1"          # overlay JPEGs in tests/out/
```

`run.sh` looks for Chrome in `/Applications`, then `~/Applications`; set
`CHROME=` to point elsewhere. Anything that reads `test-photos/` only runs
on a machine that has them (they are gitignored, so not every clone does).

Simulated L2 sheets (render → fake photo → scan with no settings):
`PAGE=synthetic tests/run.sh "n=150&seed=7"` (688/689 pass over 5 seeds, 0
misreads; unprintably tall cards are skipped). `tests/profile.html` times
each scan stage. Don't chain many runs in one command: each takes ~1 min.

Or open http://127.0.0.1:8765/tests/photos.html. With L1 dropped, the photo
suite is the 15 t1–t5 L2 photos (587 correct, 18 flagged, 7 wrong = the
known glare-on-pencil misses). The original s1–s5 calibration set (L1; 549
correct, 0 wrong across 4 conditions × 4 scales) can no longer be read.

## The user's assessments repo

`~/Documents/Code/Computer-Science-Technology-Assessment` (on the first
machine): Typst sources. Cards are embedded as images, e.g.
`#image("../assets/zipgrade_25.png", height: 120mm)`, sometimes at the bottom
of a content page, so the scanner must tolerate scale and surrounding content.
SVG export from the builder drops in directly (verified with typst 0.14).

## Test photos

`test-photos/` (JPEG, fake names; **local only, never committed**: gitignored, ~85 MB). Ground truth is
`tests/expected.js`. Note on s3: the plan said Q7 blank, but the printed sheet
has Q7 = B filled, so expected uses B. Photo conditions per sheet: flat,
angle, uneven (shadow/glare), rotated 180°. Sheet s6 (16Q card embedded in a
Typst page at 120 mm) is not photographed yet.

| Sheet | Config | Fill |
|---|---|---|
| s1 | 25Q A–E, ver A–B, title "OMR Test 25Q" | cycle A–E; dark pencil; version A (lightly filled) |
| s2 | same | cycle E–A; pen Q1–12, light pencil Q13–25, check marks, circled; version B |
| s3 | same | cycle A–E except Q3 blank, Q5 A+C, Q10 B erased → E, Q14 C X'd → D, stray line Q20, doodles; no version |
| s4 | 50Q A–E, ver A–D, "OMR Test 50Q" | cycle A–E; version C |
| s5 | 10Q T/F, no versions, "OMR Test TF" | T,F,T,F… |
| s6 | 16Q embedded in a Typst quiz page at height 120mm | TEJ1O key: C B D A C D C E B B E A C D A B |

Known flags (expected, need teacher review): s1 version bubble half-filled
under glare; s3 Q14 X'd-out C reads as dark as the filled D (`multiple`);
one very light pencil mark on s2.

## Real-world L2 results (2026-12-01)

Photos `test-photos/t1..t5-{flat,angled,far}.jpg` (sheets from
`tests/print/l2-test-sheets.typ`; expected answers in `tests/print/cards.js`).
**All 15 identified from the ID strip with no settings, every one as the
correct sheet.** Fixes this needed: per-cell local paper level in the strip
(toner glare), keystone-aware top-right prediction, wider size ratio.

Reading: 7 wrong, all the same failure: **glare on graphite** makes a pencil
fill photograph as light as blank paper (t1-flat Q14/Q15/version, t1-angled
Q25, t3-flat Q35/Q36/version; e.g. filled 12% vs blank 8–11% darkness). The
same bubbles read or flag fine in the other photos of the sheet (t3-far 51/51).
Mitigation so far: an otherwise-blank row with a bubble ≥0.1 darker than
blank is flagged. Tried and rejected: "letter hidden" speckle test (flagged
many true blanks). Ideas: live-camera glare detection/warning, combining two
frames, photo guidance (avoid overhead light reflecting off the sheet).

## Status (2026-12-01, session retired)

Deployed on the user's Netlify from GitHub `release` (see Releasing).
`main` never deploys, so push it freely; merging to `release` costs credits.
Verified by the user on iPhone 12 mini Safari: camera full-screen and sized
(incl. after switching cameras), overlay aligned, sounds play, new quiz
from scanned key works. Old MBP FaceTime cam: blurry but read correctly.

Open items, roughly by value:
- Glare on pencil can still make a fill read blank (see real-world results).
  Ideas: glare/low-quality warning (user declined for now), multi-frame
  max-darkness merge.
- PWA/offline install (manifest + service worker; note CSP).
- Duplicate-scan detection; typed student names (CSV uses label only).
- Version with no key: if a paper bubbles a version whose key is empty
  (e.g. B when only A is keyed), it grades 0/0 "–" with no flag. Preferred
  fix (user deferred to save deploys): show "no key for B" and count it in
  Check. Versions follow the sheet (version bubbles), not entered keys;
  single-version quizzes hide all version UI.
- Benchmark plain-JS reader vs OpenCV.js (user agreed to defer).
- License not chosen (README says "Not yet chosen").
- L1 photos (`test-photos/s1–s5`, ~85 MB) unused since L1 was dropped; user
  hasn't decided whether to archive them outside the repo.

Tests: `PAGE=unit tests/run.sh` (grading, parsing, stats, CSV),
`PAGE=quiz-e2e tests/run.sh` (quiz flow, Results, backup round trip),
`PAGE=newquiz-e2e tests/run.sh` (quiz from key), `tests/fakecam.sh`
(live camera via Chrome's fake webcam; `?switch=1` variant in
camera-e2e), `tests/run.sh` (t1–t5 photos), `PAGE=synthetic`.
Headless camera needs GPU: run.sh doesn't pass --disable-gpu.
set1 photos: key = TEJ1O 16 answers, version A; students' intended answers
not recorded.

## Releasing

Netlify's production branch is **`release`**; branch deploys and deploy
previews are off. Pushing `main` does nothing, so push work there as it is
ready. A production deploy costs **15 of 300 monthly credits** (~20/month), so
batch changes and merge only when asked.

```bash
git switch release && git merge --ff-only main && git push
git tag -a v1.1.0 -m "what changed" && git push --tags   # tags don't deploy
git switch main
```

Version numbers are for support ("which version do you have?"), not for a
public audience: bump the minor for a batch of features, the patch for fixes.
`src/version.js` holds `VERSION`, shown at the right of the mode bar by
`src/version-badge.js` and recorded in backup files as `appVersion`. **Bump it
in the same batch as the changes**, before merging to `release` — nothing
derives it automatically.

`netlify.toml`'s `ignore` command cancels a deploy whose diff touches only
README/CLAUDE/docs/tests/samples. Netlify keeps every past deploy, so a bad
release can be rolled back from the dashboard without a new build.

## Roadmap

1. ~~Sheet builder~~
2. ~~Read still photos~~
3. ~~Quizzes + keys + grading + review/override, IndexedDB storage~~
4. ~~Item analysis + stats~~
5. ~~Live camera capture~~, ~~backup/export~~, PWA/offline install (open)
6. (Later) Multi-page PDF import for copier scans
