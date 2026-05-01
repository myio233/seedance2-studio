#!/usr/bin/env python3
import http.server
import socketserver
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1] / 'frontend'
PORT = 5622


class ReusableTCPServer(socketserver.TCPServer):
    allow_reuse_address = True


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def _apply_history_fallback(self):
        parsed = urlparse(self.path)
        request_path = parsed.path or '/'
        candidate = (ROOT / request_path.lstrip('/')).resolve()
        if request_path != '/' and not candidate.exists() and '.' not in Path(request_path).name:
            self.path = '/index.html'

    def do_GET(self):
        self._apply_history_fallback()
        return super().do_GET()

    def do_HEAD(self):
        self._apply_history_fallback()
        return super().do_HEAD()


with ReusableTCPServer(('127.0.0.1', PORT), Handler) as httpd:
    print(f'Frontend running at http://127.0.0.1:{PORT}')
    httpd.serve_forever()
