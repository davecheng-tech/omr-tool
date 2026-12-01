#!/bin/zsh
# Builds a fake webcam stream (MJPEG, 30 fps) from test photos: each photo
# shown ~3.3 s with empty-desk gaps, then runs the live-camera test with it.
# Needs `python3 tests/serve.py`. Usage: tests/fakecam.sh [photo,photo,...] [mode=key]
cd "$(dirname "$0")/.."
PHOTOS=${1:-set1-student_a,set1-student_b,set1-student_c,set1-student_d,set1-student_e}
PAGE=fakecam tests/run.sh "photos=$PHOTOS" >/dev/null
mkdir -p tests/out/fakecam
python3 - "$PHOTOS" <<'PY'
import sys
names = sys.argv[1].split(',')
seq = [('desk', 30)] + [x for n in names for x in ((n, 100), ('desk', 45))] + [('desk', 300)]
with open('tests/out/fakecam/stream.mjpeg', 'wb') as out:
    for name, k in seq:
        frame = open(f'tests/out/frame-{name}.jpg', 'rb').read()
        out.write(frame * k)
PY
CHROME_FLAGS="--use-fake-ui-for-media-stream --use-fake-device-for-media-stream --use-file-for-fake-video-capture=$PWD/tests/out/fakecam/stream.mjpeg --autoplay-policy=no-user-gesture-required" \
  PAGE=camera-e2e WAIT=300 tests/run.sh "$2"
