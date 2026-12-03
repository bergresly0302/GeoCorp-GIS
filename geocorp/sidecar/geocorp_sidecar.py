#!/usr/bin/env python3
"""Local, read-only MBTiles sidecar. Serves the app and a single preselected map.

Standard library only. No arbitrary path or file-selection API is exposed.
Run: python3 sidecar/geocorp_sidecar.py --map /path/to/map.mbtiles
"""
import argparse
import hashlib
import json
import mimetypes
import pathlib
import re
import sqlite3
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit

MAX_TILE = 10 * 1024 * 1024
ROOT = pathlib.Path(__file__).resolve().parent.parent / 'dist'


def open_map(path):
    return sqlite3.connect(path.as_uri() + '?mode=ro', uri=True, timeout=2)


def inspect_map(path):
    """Only accept indexed raster tile tables with explicit zoom metadata."""
    with open_map(path) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tiles'").fetchone():
            raise ValueError('Missing tiles table')
        columns = {r[1] for r in db.execute('PRAGMA table_info(tiles)')}
        if not {'zoom_level', 'tile_column', 'tile_row', 'tile_data'} <= columns:
            raise ValueError('Missing required tile columns')
        indexes = db.execute('PRAGMA index_list(tiles)').fetchall()
        indexed = False
        for index in indexes:
            # Index identifiers come only from SQLite; safely quote them.
            name = index[1].replace('"', '""')
            cols = [row[2] for row in db.execute(f'PRAGMA index_info("{name}")')]
            if not index[4] and cols[:3] == ['zoom_level', 'tile_column', 'tile_row']:
                indexed = True
        if not indexed:
            raise ValueError('A zoom_level, tile_column, tile_row index is required; the sidecar will not scan large archives')
        if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='metadata'").fetchone():
            raise ValueError('Metadata table with explicit minzoom, maxzoom and format is required')
        metadata = dict(db.execute("SELECT name, value FROM metadata WHERE length(value) <= 4096 AND name IN ('name','minzoom','maxzoom','bounds','center','attribution','format')"))
        try:
            low, high = int(metadata['minzoom']), int(metadata['maxzoom'])
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError('Valid minzoom and maxzoom metadata are required') from exc
        if not 0 <= low <= high <= 44 or metadata.get('format', '').lower() not in ('png', 'jpg', 'jpeg', 'webp'):
            raise ValueError('Only z0–44 PNG, JPEG or WebP raster MBTiles are supported')
        stat = path.stat()
        fingerprint = f'{path}\0{stat.st_dev}\0{stat.st_ino}\0{stat.st_size}\0{stat.st_mtime_ns}'
        layer = {'id': 'sidecar-' + hashlib.sha256(fingerprint.encode()).hexdigest()[:24], 'name': (metadata.get('name') or path.stem)[:200],
                 'source': 'sidecar', 'kind': 'custom', 'attribution': (metadata.get('attribution') or '')[:2000],
                 'minZoom': low, 'maxZoom': high, 'size': path.stat().st_size, 'createdAt': '1970-01-01T00:00:00Z', 'builtin': False}
        try:
            bounds = [float(x) for x in metadata.get('bounds', '').split(',')]
            if len(bounds) == 4 and -180 <= bounds[0] < bounds[2] <= 180 and -85.05112878 <= bounds[1] < bounds[3] <= 85.05112878:
                layer['bounds'] = bounds
        except ValueError:
            pass
        try:
            center = [float(x) for x in metadata.get('center', '').split(',')]
            if len(center) == 3 and -180 <= center[0] <= 180 and -85.05112878 <= center[1] <= 85.05112878 and low <= center[2] <= high:
                layer['center'] = center
        except ValueError:
            pass
        return layer


def get_tile(path, layer, z, x, y):
    if z < layer['minZoom'] or z > layer['maxZoom'] or x < 0 or y < 0 or x >= 2**z or y >= 2**z:
        return None
    with open_map(path) as db:
        # Fetch only bounded BLOBs. Indexed lookups avoid reading the archive.
        row = db.execute('SELECT tile_data FROM tiles WHERE zoom_level=? AND tile_column=? AND tile_row=? AND length(tile_data)<=? LIMIT 1',
                         (z, x, 2**z - 1 - y, MAX_TILE)).fetchone()
    if not row or not isinstance(row[0], bytes):
        return None
    b = row[0]
    if b.startswith(b'\x89PNG\r\n\x1a\n'): return b, 'image/png'
    if b.startswith(b'\xff\xd8\xff'): return b, 'image/jpeg'
    if len(b) >= 12 and b[:4] == b'RIFF' and b[8:12] == b'WEBP': return b, 'image/webp'
    return None


def make_handler(path, layer):
    stat = path.stat()
    fingerprint = (stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns)
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            expected_host = f'127.0.0.1:{self.server.server_port}'
            if self.headers.get('Host') != expected_host:
                return self.send_error(403)
            origin = self.headers.get('Origin')
            if origin and origin != 'http://' + expected_host:
                return self.send_error(403)
            if self.headers.get('Sec-Fetch-Site', '') not in ('', 'same-origin', 'none'):
                return self.send_error(403)
            url = urlsplit(self.path)
            if url.path.startswith('/api/sidecar/'):
                try:
                    current = path.stat()
                    if (current.st_dev, current.st_ino, current.st_size, current.st_mtime_ns) != fingerprint:
                        return self.send_error(503, 'Map changed; restart sidecar')
                except OSError:
                    return self.send_error(503, 'Map unavailable')
            if url.path == '/api/sidecar/layer':
                return self.send_bytes(json.dumps(layer).encode(), 'application/json', 'no-store')
            match = re.fullmatch(r'/api/sidecar/tile/(sidecar-[0-9a-f]{24})/(\d{1,2})/(\d{1,14})/(\d{1,14})', url.path)
            if match:
                if match.group(1) != layer['id']: return self.send_error(404)
                try:
                    tile = get_tile(path, layer, *map(int, match.groups()[1:]))
                except sqlite3.Error:
                    return self.send_error(503, 'Map unavailable')
                if tile is None: return self.send_error(404)
                return self.send_bytes(*tile, 'no-store')
            if url.path.startswith('/api/'):
                return self.send_error(404)
            # Only packaged assets are served, never arbitrary disk paths.
            relative = unquote(url.path).lstrip('/') or 'index.html'
            candidate = (ROOT / relative).resolve()
            if ROOT not in candidate.parents or not candidate.is_file():
                if '.' in pathlib.PurePosixPath(relative).name: return self.send_error(404)
                candidate = ROOT / 'index.html'
            try: data = candidate.read_bytes()
            except OSError: return self.send_error(404)
            return self.send_bytes(data, mimetypes.guess_type(candidate.name)[0] or 'application/octet-stream', 'no-cache')

        def send_bytes(self, body, content_type, cache):
            self.send_response(200)
            self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', cache)
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
            self.send_header('Referrer-Policy', 'no-referrer')
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_args):
            pass  # Avoid logging local map paths or requests.
    return Handler


def main():
    parser = argparse.ArgumentParser(description='Serve one read-only MBTiles map and GeoCorp locally.')
    parser.add_argument('--map', required=True, help='Path to an indexed raster MBTiles file')
    parser.add_argument('--port', type=int, default=43121)
    args = parser.parse_args()
    if not ROOT.joinpath('index.html').is_file(): parser.error('Build the app first with npm run build')
    path = pathlib.Path(args.map).expanduser().resolve(strict=True)
    if not path.is_file(): parser.error('Map is not a regular file')
    try: layer = inspect_map(path)
    except (ValueError, sqlite3.Error) as exc: parser.error(str(exc))
    if not 1 <= args.port <= 65535: parser.error('Invalid port')
    server = ThreadingHTTPServer(('127.0.0.1', args.port), make_handler(path, layer))
    print(f'GeoCorp local sidecar: http://127.0.0.1:{server.server_port}/', flush=True)
    print('Read-only map; stop with Ctrl+C. This is not a synchronization server.', flush=True)
    try: server.serve_forever()
    except KeyboardInterrupt: pass
    finally: server.server_close()


if __name__ == '__main__':
    main()
