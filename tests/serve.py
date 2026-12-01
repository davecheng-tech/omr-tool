"""Static dev server for tests (127.0.0.1 only). Also accepts
POST /results from tests/photos.html and writes the body to
tests/out/results.txt, so headless Chrome runs can be read from the shell.

    python3 tests/serve.py            # then open http://127.0.0.1:8765/tests/photos.html
"""
import http.server
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'tests', 'out')


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def do_POST(self):
        # POST /results          -> tests/out/results.txt
        # POST /results/<name>   -> tests/out/<name>   (e.g. debug PNGs)
        path = self.path.split('?')[0]
        name = 'results.txt' if path == '/results' else path[len('/results/'):]
        if not path.startswith('/results') or not name or '/' in name or name.startswith('.'):
            self.send_error(404)
            return
        body = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        os.makedirs(OUT, exist_ok=True)
        with open(os.path.join(OUT, name), 'wb') as f:
            f.write(body)
        self.send_response(204)
        self.end_headers()

    def end_headers(self):
        # Dev server: never let the browser reuse stale app files.
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, *a):
        pass


port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
http.server.ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()
