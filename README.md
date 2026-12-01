# omr-tool

A browser-only bubble-sheet (OMR) grader to replace Zipgrade. All student data
(name crops, responses, scores) stays in the browser's storage on a
board-owned device. No server, no cloud, no build step.

## Run locally

Camera access and ES modules need `http://localhost` or HTTPS, not `file://`:

```
python3 -m http.server 8765 --bind 127.0.0.1
```

Then open http://127.0.0.1:8765/ (sheet builder) or http://127.0.0.1:8765/scan.html
(read photos of filled sheets; the builder's **Scan** link carries the sheet settings over).

## Privacy design

- Static files only. Hosting serves code; nothing is sent back.
- `index.html` sets a Content-Security-Policy with `connect-src 'none'`, so the
  browser itself blocks the app from making network requests.

## Layout

- `src/layout.js`: sheet geometry (mm). Shared by the printer and the scanner.
  **Bump `LAYOUT_VERSION` and keep the old geometry if constants change**,
  or sheets already printed will stop scanning.
- `src/render-svg.js`: layout to SVG, with optional filled answer key.
- `src/builder.js`: the sheet builder page.
- `src/scan/`: the photo reader (plain JS, no dependencies): corner squares →
  perspective correction → bubble darkness → answers, with unclear marks
  flagged for review rather than guessed.
- `scan.html`, `src/scan-page.js`: the scanner page.

## Tests

```
python3 tests/serve.py   # then open http://127.0.0.1:8765/tests/photos.html
tests/run.sh             # or headless: prints the report
```

Photos go in `test-photos/`; expected answers in `tests/expected.js`.

## Typst

Download the SVG and embed it at its native width (shown in the builder), e.g.

```typst
#image("tej1o-programming-quiz-16q-abcde.svg", width: 111mm)
```

Scaling it down works for scanning, but smaller bubbles are harder for students to fill.

## Roadmap

1. ~~Sheet builder (printable, SVG/PNG, answer-key cards)~~
2. ~~Read still photos: fiducials → perspective correction → bubble darkness~~
3. ~~Quizzes, keys (versions, points, multiple accepted answers), grading, review/override~~
4. ~~Item analysis and stats~~
5. Live camera capture (works with Continuity Camera on a Mac), offline install, backup/export
