#!/bin/zsh
# Runs tests/photos.html in headless Chrome and prints the report.
# Needs `python3 tests/serve.py` running. Usage: tests/run.sh [query]
# PAGE=synthetic tests/run.sh "n=60" runs tests/synthetic.html instead.
cd "$(dirname "$0")/.."
rm -f tests/out/results.txt
PROFILE=$(mktemp -d)
# Chrome lives in /Applications on some machines and ~/Applications on others;
# set CHROME to override.
: ${CHROME:="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}
[[ -x $CHROME ]] || CHROME="$HOME/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
if [[ ! -x $CHROME ]]; then
  echo "Chrome not found; set CHROME=/path/to/Google Chrome" >&2
  exit 1
fi
"$CHROME" --headless=new \
  --no-first-run --user-data-dir="$PROFILE" ${=CHROME_FLAGS} "http://127.0.0.1:8765/tests/${PAGE:-photos}.html?$1" >/dev/null 2>&1 &
PID=$!
for i in {1..${WAIT:-600}}; do
  [[ -s tests/out/results.txt ]] && break
  sleep 0.5
done
kill $PID 2>/dev/null; wait $PID 2>/dev/null
rm -rf "$PROFILE" 2>/dev/null
cat tests/out/results.txt 2>/dev/null || echo "no results (timeout)"
