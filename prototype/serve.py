#!/usr/bin/env python3
"""Serve the BIG_BERLIN_HACK folder without browser caching, so edits show up on reload.

Usage (from anywhere):  python3 prototype/serve.py [port]
Then open http://127.0.0.1:8770/prototype/  (the page loads the data pack from ../arbio-bbh-2026/data).
"""
import functools
import http.server
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8770


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    handler = functools.partial(NoCacheHandler, directory=ROOT)
    with http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler) as httpd:
        print(f"Serving {ROOT} at http://127.0.0.1:{PORT}/prototype/")
        httpd.serve_forever()
