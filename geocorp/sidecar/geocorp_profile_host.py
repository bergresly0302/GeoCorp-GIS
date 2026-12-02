#!/usr/bin/env python3
"""Experimental loopback-only project volume host for the built GeoCorp app."""
import argparse
import base64
import json
import mimetypes
import pathlib
import re
import sqlite3
import secrets
import sys
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit

from profile_store import open_project_profile, ProfileError, ProfileConflict, MAX_PROFILE_BYTES
from geocorp_sidecar import inspect_map, get_tile

PROJECT = pathlib.Path(__file__).resolve().parent.parent
DIST = PROJECT / 'dist'
BOOTSTRAP = pathlib.Path(__file__).with_name('profile_bootstrap.js')
MAX_REQUEST = 128 * 1024 * 1024


def migrate_snapshot(store, source):
    """Import a manual snapshot into a new, empty profile only; preserve source."""
    path = pathlib.Path(source).expanduser().resolve(strict=True)
    if not path.is_file() or path.stat().st_size > MAX_PROFILE_BYTES * 2:
        raise ProfileError('Snapshot is unavailable or too large')
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError, UnicodeError) as exc:
        raise ProfileError('Snapshot could not be read') from exc
    if not isinstance(data, dict) or data.get('format') != 'geocorp-local-record-snapshot' or data.get('version') != 1 or not isinstance(data.get('entries'), dict):
        raise ProfileError('Unrecognized snapshot format')
    revision, existing = store.read()
    if revision != 0 or existing:
        raise ProfileError('Profile is not new and empty; import was not performed')
    store.replace(revision, data['entries'])
    if store.read() != (1, data['entries']):
        raise ProfileError('Snapshot verification failed; do not remove the source file')


def make_handler(store, token, map_path=None, map_layer=None):
    profile_id = store.identity()
    if map_path is not None:
        stat = map_path.stat()
        map_fingerprint = (stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns)
    else:
        map_fingerprint = None
    class Handler(BaseHTTPRequestHandler):
        def allowed(self, mutation=False):
            host = f'127.0.0.1:{self.server.server_port}'
            origin = self.headers.get('Origin')
            site = self.headers.get('Sec-Fetch-Site', '')
            return (self.headers.get('Host') == host and
                    (origin is None or origin == 'http://' + host) and
                    (not mutation or origin == 'http://' + host) and
                    site in ('', 'same-origin', 'none'))

        def auth(self, mutation=False):
            return self.allowed(mutation) and secrets.compare_digest(self.headers.get('X-GeoCorp-Profile-Token', ''), token)

        def send_data(self, status, data, mime='application/json; charset=utf-8'):
            self.send_response(status)
            self.send_header('Content-Type', mime)
            self.send_header('Content-Length', str(len(data)))
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('X-Frame-Options', 'DENY')
            self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
            self.send_header('Referrer-Policy', 'no-referrer')
            self.end_headers()
            try: self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError): pass

        def reply(self, status, value):
            self.send_data(status, json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf-8'))

        def do_GET(self):
            if not self.allowed(): return self.send_error(403)
            path = urlsplit(self.path).path
            if path == '/api/profile/health':
                if not self.auth(): return self.send_error(403)
                try:
                    store.current_revision()
                    return self.reply(200, {'ok': True})
                except ProfileError:
                    return self.reply(503, {'error': 'profile unavailable'})
            if path == '/api/profile/records':
                if not self.auth(): return self.send_error(403)
                try:
                    revision, entries = store.read()
                    return self.reply(200, {'revision': revision, 'entries': entries, 'profileId': profile_id})
                except ProfileError:
                    return self.reply(503, {'error': 'profile unavailable'})
            if path.startswith('/api/profile/media/'):
                if not self.auth(): return self.send_error(403)
                media_id = unquote(path[len('/api/profile/media/'):])
                try:
                    row = store.get_media(media_id)
                except ProfileError:
                    return self.reply(503, {'error': 'media unavailable'})
                if row is None: return self.send_error(404)
                mime, blob = row
                return self.reply(200, {'dataUrl': f'data:{mime};base64,' + base64.b64encode(blob).decode('ascii')})
            if path.startswith('/api/sidecar/') and map_path is not None and map_layer is not None:
                try:
                    stat = map_path.stat()
                    if (stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns) != map_fingerprint:
                        return self.send_error(503, 'Map changed; restart host')
                except OSError:
                    return self.send_error(503, 'Map unavailable')
                if path == '/api/sidecar/layer': return self.reply(200, map_layer)
                match = re.fullmatch(r'/api/sidecar/tile/(sidecar-[0-9a-f]{24})/(\d{1,2})/(\d{1,14})/(\d{1,14})', path)
                if not match or match.group(1) != map_layer['id']: return self.send_error(404)
                try: tile = get_tile(map_path, map_layer, *map(int, match.groups()[1:]))
                except sqlite3.Error: return self.send_error(503, 'Map unavailable')
                if tile is None: return self.send_error(404)
                return self.send_data(200, *tile)
            if path.startswith('/api/') or path == '/sw.js': return self.send_error(404)
            relative = unquote(path).lstrip('/') or 'index.html'
            candidate = (DIST / relative).resolve()
            if DIST not in candidate.parents or not candidate.is_file():
                if '.' in pathlib.PurePosixPath(relative).name: return self.send_error(404)
                candidate = DIST / 'index.html'
            try:
                data = candidate.read_bytes()
                if candidate == DIST / 'index.html':
                    script = BOOTSTRAP.read_text(encoding='utf-8').replace('__PROFILE_TOKEN__', json.dumps(token))
                    if b'</head>' not in data: return self.send_error(500)
                    data = data.replace(b'</head>', ('<script>' + script + '</script></head>').encode('utf-8'), 1)
            except OSError:
                return self.send_error(503)
            return self.send_data(200, data, mimetypes.guess_type(candidate.name)[0] or 'application/octet-stream')

        def do_POST(self):
            path = urlsplit(self.path).path
            if path.startswith('/api/profile/media/'):
                if not self.auth(mutation=True): return self.send_error(403)
                if self.headers.get('Content-Type', '').split(';', 1)[0].strip().lower() != 'application/json': return self.send_error(415)
                try:
                    length = int(self.headers.get('Content-Length', ''))
                    if length <= 0 or length > MAX_REQUEST: return self.send_error(413)
                    payload = json.loads(self.rfile.read(length).decode('utf-8'))
                except (ValueError, UnicodeError):
                    return self.send_error(400)
                if not isinstance(payload, dict) or set(payload) != {'dataUrl'} or not isinstance(payload['dataUrl'], str):
                    return self.send_error(400)
                match = re.fullmatch(r'data:(image/[a-z0-9.+-]{1,40});base64,([A-Za-z0-9+/=\r\n]+)', payload['dataUrl'])
                if not match: return self.send_error(400)
                try:
                    blob = base64.b64decode(match.group(2), validate=True)
                except (ValueError, TypeError):
                    return self.send_error(400)
                media_id = unquote(path[len('/api/profile/media/'):])
                try:
                    store.put_media(media_id, match.group(1), blob)
                except ProfileError as exc:
                    message = str(exc)
                    if 'too large' in message or 'full' in message: return self.reply(413, {'error': message})
                    if 'Invalid' in message: return self.send_error(400)
                    return self.reply(503, {'error': 'media write failed'})
                return self.reply(200, {'ok': True})
            if path != '/api/profile/records': return self.send_error(404)
            if not self.auth(mutation=True): return self.send_error(403)
            if self.headers.get('Content-Type', '').split(';', 1)[0].strip().lower() != 'application/json': return self.send_error(415)
            try:
                length = int(self.headers.get('Content-Length', ''))
                if length <= 0 or length > MAX_REQUEST: return self.send_error(413)
                payload = json.loads(self.rfile.read(length).decode('utf-8'))
                if not isinstance(payload, dict) or set(payload) != {'revision', 'key', 'value'}: return self.send_error(400)
                if payload['value'] is not None and not isinstance(payload['value'], str): return self.send_error(400)
                revision = store.change(payload['revision'], payload['key'], payload['value'])
                return self.reply(200, {'revision': revision})
            except ProfileConflict:
                return self.reply(409, {'error': 'profile changed elsewhere'})
            except (ProfileError, ValueError, UnicodeError, OSError):
                return self.reply(503, {'error': 'profile write failed'})

        def do_DELETE(self):
            path = urlsplit(self.path).path
            if not path.startswith('/api/profile/media/'): return self.send_error(404)
            if not self.auth(mutation=True): return self.send_error(403)
            media_id = unquote(path[len('/api/profile/media/'):])
            try:
                removed = store.delete_media(media_id)
            except ProfileError as exc:
                if 'Invalid' in str(exc): return self.send_error(400)
                return self.reply(503, {'error': 'media delete failed'})
            return self.reply(200, {'ok': True, 'removed': removed})

        def handle(self):
            try: super().handle()
            except (BrokenPipeError, ConnectionResetError): pass

        def log_message(self, *_args):
            pass
    return Handler


def main():
    parser = argparse.ArgumentParser(description='Run GeoCorp locally with a project volume.')
    parser.add_argument('--port', type=int, default=43122)
    parser.add_argument('--open', action='store_true', help='Open the local app in the default browser')
    parser.add_argument('--map', help='Optional indexed raster MBTiles file to serve read-only')
    parser.add_argument('--import-records', metavar='SNAPSHOT', help='Import a manual record snapshot into a new empty volume before starting')
    parser.add_argument('--token', help='Session token to embed in served pages (generated when omitted; used by the dev orchestrator)')
    args = parser.parse_args()
    if not 1 <= args.port <= 65535: parser.error('Invalid port')
    if args.token is not None and (not args.token or len(args.token) > 512): parser.error('Invalid token')
    if not (DIST / 'index.html').is_file(): parser.error('App build is missing. Run npm install and npm run build first.')
    try:
        store = open_project_profile(PROJECT)
        if args.import_records:
            migrate_snapshot(store, args.import_records)
            print('Snapshot imported and verified. The original file was not changed.')
        map_path = pathlib.Path(args.map).expanduser().resolve(strict=True) if args.map else None
        if map_path is not None and not map_path.is_file(): raise ProfileError('Map is not a regular file')
        map_layer = inspect_map(map_path) if map_path is not None else None
        token = args.token if args.token is not None else secrets.token_urlsafe(32)
        server = ThreadingHTTPServer(('127.0.0.1', args.port), make_handler(store, token, map_path, map_layer))
    except (OSError, ProfileError, ValueError, sqlite3.Error) as exc:
        print(f'Cannot start project volume: {exc}', file=sys.stderr)
        return 1
    print(f'Project volume: {store.path}', flush=True)
    print(f'Open http://127.0.0.1:{args.port}/ in your browser. Keep this window open. Press Ctrl+C to stop.', flush=True)
    if args.open:
        try: webbrowser.open(f'http://127.0.0.1:{args.port}/')
        except Exception: print('Could not open a browser automatically; open the address above.', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == '__main__':
    sys.exit(main())
