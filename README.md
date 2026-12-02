# OMR Tool

A bubble-sheet scanner and grader that runs entirely in the browser. Design and
print answer sheets, scan them with any camera (phone, webcam, document camera),
and get scores and item analysis. No server, no accounts, no build step. Student
data never leaves the device.

![Sheet builder](docs/sheet-builder.png)

## Why

Our board stopped allowing Zipgrade, most likely because it uploads images of
students' handwritten names. Scantron doesn't give per-question item analysis.
OMR Tool keeps every image and score in the browser's own storage on the
teacher's device. The app is static files; a Content-Security-Policy with
`connect-src 'none'` means the browser itself blocks any network request.

## Features

- **Sheet builder**: 1–100 questions; choices A–E, A–D, A–C, T/F or A/B;
  optional version bubbles (A–D) and name box. Print several per page, or
  export SVG/PNG to embed in a test (e.g. Typst `#image("…svg", width: 170mm)`).
  Any print scale works.
- **Self-identifying sheets**: a small binary strip encodes the sheet's layout,
  so any sheet scans with no settings, and a quiz can be created by scanning
  its answer key.
- **Live camera scanning**: auto-capture once the sheet is steady, keeping the
  cleanest of ~2 s of frames; a beep per sheet; no duplicate saves. Works with
  iPhone/iPad Safari, Continuity Camera (incl. Desk View), webcams. Photo upload too.
- **Grading**: answer keys per version, per-question points, alternative
  answers (`C / D`) and multi-bubble answers (`C+D`). Unclear marks are flagged
  for review, never guessed. Tap a bubble in the straightened image to override.
  Grades recompute instantly when the key changes.
- **Results**: mean, median, min, max, SD; per-question % correct,
  discrimination (top 27% vs bottom 27%), and response counts. Tap a response
  to accept it as correct too.
- **Export**: scores CSV, item-analysis CSV, and a full JSON backup (including
  images) with restore.

## How it works

Everything is plain ES modules (~3,400 lines), no dependencies, no OpenCV.

**Sheet geometry** (`src/layout.js`): all positions in mm. Four corner squares
(top-left hollow); a 24-cell ID strip between the bottom two encodes layout
version, question count, choice set, columns, version bubbles and name box,
with a CRC-5 (`src/sheet-id.js`). Strip cells sit at fixed *fractions* of the
bottom-corner distance, so they can be read through a homography to the unit
square before the card's size is known.

**Finding the sheet** (`src/scan/fiducials.js`, `identify.js`): adaptive
threshold → connected components → square-ish blobs. Candidate corner sets are
built from bottom-corner pairs that have a strip-like line between them (a
cheap, perspective-corrected pre-check), then the top corners via a
keystone-aware parallelogram prediction. The strip is decoded (cells must be
crisp ink or paper), the layout it describes is computed, and the set is only
accepted if the printed bubble outlines appear where that layout's homography
puts them.

**Reading bubbles** (`src/scan/read.js`, `classify.js`): each bubble is
re-centred on its printed outline (shifts median-smoothed over 16 mm to absorb
paper curl), and its darkness is measured against the paper right around it
(shadows, uneven light). Darkness is normalised per sheet (typical blank vs
typical fill), then each question is `ok`, `blank`, `multiple` or `ambiguous`.
The design rule is *never confidently wrong*: doubtful marks are flagged.

**Live camera** (`src/camera.js`): frames (~1080p) go to a Web Worker running
the same scanner; capture needs two agreeing detections, then keeps the frame
with the fewest unclear marks from a short window (helps with glare).

**Storage** (`src/store.js`): IndexedDB, with `navigator.storage.persist()`.
Each paper keeps its answers plus a straightened card JPEG (~150–200 KB).

## Running it

Camera access needs HTTPS or localhost.

```sh
python3 -m http.server 8765 --bind 127.0.0.1
# open http://127.0.0.1:8765/
```

Deploy anywhere that serves static files. `netlify.toml` sets the publish
directory and security headers (CSP, `Permissions-Policy`, `no-cache`, `noindex`).
Data is per origin and per device: use Backup/Restore to move it.

This repo's own Netlify deploys from the `release` branch, not `main`: work
lands on `main`, and a merge to `release` publishes it. The version shown in
the mode bar (`src/version.js`) says which build you are looking at.

Tested on Chrome (macOS) and Safari (iOS).

## Project layout

```
index.html, quizzes.html, quiz.html   pages: sheet builder, quiz list, quiz
src/layout.js, sheet-id.js            sheet geometry and ID strip
src/render-svg.js, builder.js         sheet rendering and builder page
src/scan/                             scanner (DOM-free; also runs in a worker)
src/camera.js, capture-dialog.js      live camera
src/grade.js, analysis.js             grading, key format, statistics
src/store.js, export.js               IndexedDB, CSV, backup/restore
tests/                                browser-based tests (see below)
```

## Tests

Tests run in the browser; no Node required. `tests/serve.py` serves the repo
and accepts result POSTs so `tests/run.sh` can drive headless Chrome:

```sh
python3 tests/serve.py &
PAGE=unit tests/run.sh            # grading, key parsing, stats, CSV
PAGE=synthetic tests/run.sh       # render sheets, fake photos, scan with no settings
PAGE=quiz-e2e tests/run.sh        # quiz flow: scan, override, results, backup round trip
tests/run.sh                      # real photos vs tests/expected.js
tests/fakecam.sh                  # live camera via Chrome's fake webcam
```

`run.sh` looks for Chrome in `/Applications`, then `~/Applications`; if yours
is elsewhere, set `CHROME=/path/to/Google Chrome` or the run just times out
with `no results`.

The photo-based suites need `test-photos/`, which isn't in the repo: the photos
are real filled sheets with handwriting. The unit and synthetic suites run
without them.

## Limitations

- **Glare on pencil.** Under overhead light, a pencil fill can photograph
  almost as light as paper and read as blank. Tilting the sheet or the phone
  helps; a quick look at flagged papers is still worthwhile.
- A double mark where one fill is much lighter is flagged rather than read as
  a combination.
- Names are stored as images only (that's the point), so CSV exports use an
  optional typed label.
- Backups are manual, and Safari may clear site data after a week unused.
  Adding the site to the home screen helps.
- No offline/PWA install yet.

## Changing the sheet format

Printed sheets outlive code. If any geometry constant changes, add a new layout
version in `src/layout.js` (the ID strip encodes it) and keep the old one so
existing printouts still scan.

## License

Not yet chosen. Ask before reusing.
