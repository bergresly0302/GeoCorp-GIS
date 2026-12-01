import base64
import http.client
import json
import sqlite3
import pathlib
import sys
import tempfile
import threading
from http.server import ThreadingHTTPServer

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / 'sidecar'))
from geocorp_profile_host import make_handler, migrate_snapshot
from profile_store import open_project_profile, ProfileError, MAX_MEDIA_BYTES
from geocorp_sidecar import inspect_map

with tempfile.TemporaryDirectory() as tmp:
    root = pathlib.Path(tmp)
    store = open_project_profile(root)
    source = root / 'snapshot.json'
    source.write_text(json.dumps({'format': 'geocorp-local-record-snapshot', 'version': 1, 'entries': {'geocorp.records.v1': 'test'}}), encoding='utf-8')
    migrate_snapshot(store, source)
    assert store.read() == (1, {'geocorp.records.v1': 'test'})
    try: migrate_snapshot(store, source)
    except ProfileError: pass
    else: raise AssertionError('Refused to replace a nonempty profile')
    assert source.exists() and store.read()[1]['geocorp.records.v1'] == 'test'
    map_path = root / 'map.mbtiles'
    with sqlite3.connect(map_path) as db:
        db.executescript('CREATE TABLE metadata (name TEXT, value TEXT); CREATE TABLE tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB); CREATE INDEX tile_index ON tiles(zoom_level,tile_column,tile_row);')
        db.executemany('INSERT INTO metadata VALUES (?, ?)', [('format', 'png'), ('minzoom', '0'), ('maxzoom', '0')])
        db.execute('INSERT INTO tiles VALUES (0, 0, 0, ?)', (b'\x89PNG\r\n\x1a\ncontent',))
    layer = inspect_map(map_path)
    token = 'test-token'
    server = ThreadingHTTPServer(('127.0.0.1', 0), make_handler(store, token, map_path, layer))
    thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
    port = server.server_port
    host = f'127.0.0.1:{port}'
    def request(method, path, headers=None, data=None):
        conn = http.client.HTTPConnection('127.0.0.1', port, timeout=10)
        conn.request(method, path, body=data, headers=headers or {})
        response = conn.getresponse(); result = response.status, response.read(); conn.close(); return result
    try:
        assert request('GET', '/api/profile/records')[0] == 403
        assert request('GET', '/api/profile/health')[0] == 403
        assert request('GET', '/api/profile/health', {'X-GeoCorp-Profile-Token': token})[0] == 200
        assert request('GET', '/api/profile/records', {'X-GeoCorp-Profile-Token': token, 'Origin': 'https://evil.test'})[0] == 403
        assert request('GET', '/api/profile/records', {'X-GeoCorp-Profile-Token': token, 'Sec-Fetch-Site': 'cross-site'})[0] == 403
        assert request('GET', '/', {'Host': 'evil.test'})[0] == 403
        assert request('GET', '/volume/geocorp-profile.sqlite3')[0] == 404
        assert request('GET', '/sw.js')[0] == 404
        assert json.loads(request('GET', '/api/sidecar/layer')[1])['id'] == layer['id']
        assert request('GET', f'/api/sidecar/tile/{layer["id"]}/0/0/0')[1].startswith(b'\x89PNG')
        with map_path.open('ab') as map_file: map_file.write(b'x')
        assert request('GET', '/api/sidecar/layer')[0] == 503
        status, body = request('GET', '/api/profile/records', {'X-GeoCorp-Profile-Token': token})
        assert status == 200 and json.loads(body)['entries']['geocorp.records.v1'] == 'test'
        payload = json.dumps({'revision': 1, 'key': 'geocorp.records.v1', 'value': 'saved'})
        headers = {'X-GeoCorp-Profile-Token': token, 'Origin': f'http://{host}', 'Content-Type': 'application/json'}
        assert request('POST', '/api/profile/records', headers, payload)[0] == 200
        assert request('POST', '/api/profile/records', headers, payload)[0] == 409
        assert request('POST', '/api/profile/records', {'X-GeoCorp-Profile-Token': token, 'Content-Type': 'application/json'}, payload)[0] == 403
        assert store.read() == (2, {'geocorp.records.v1': 'saved'})
        # Photo media lives in its own table: token + origin enforced, bytes round-trip,
        # and it never enters the revision-checked registry entries.
        media_json = {'X-GeoCorp-Profile-Token': token, 'Origin': f'http://{host}', 'Content-Type': 'application/json'}
        image_b64 = base64.b64encode(b'\x89PNG-media-test').decode('ascii')
        image_url = f'data:image/png;base64,{image_b64}'
        assert request('GET', '/api/profile/media/p-test-1')[0] == 403
        assert request('POST', '/api/profile/media/p-test-1', media_json, json.dumps({'dataUrl': image_url}))[0] == 200
        assert request('POST', '/api/profile/media/p-test-1', {'X-GeoCorp-Profile-Token': token, 'Content-Type': 'application/json'}, json.dumps({'dataUrl': image_url}))[0] == 403
        status, body = request('GET', '/api/profile/media/p-test-1', {'X-GeoCorp-Profile-Token': token})
        assert status == 200 and json.loads(body)['dataUrl'] == image_url
        assert request('GET', '/api/profile/media/p-missing', {'X-GeoCorp-Profile-Token': token})[0] == 404
        assert request('POST', '/api/profile/media/bad+id', media_json, json.dumps({'dataUrl': image_url}))[0] == 400
        assert request('POST', '/api/profile/media/p-test-2', media_json, json.dumps({'dataUrl': 'data:text/html;base64,QQ=='}))[0] == 400
        status, body = request('GET', '/api/profile/records', {'X-GeoCorp-Profile-Token': token})
        assert status == 200 and 'p-test-1' not in json.loads(body)['entries']
        try:
            store.put_media('p-big', 'image/png', b'\0' * (MAX_MEDIA_BYTES + 1))
        except ProfileError:
            pass
        else:
            raise AssertionError('Oversized media was accepted')
        assert request('DELETE', '/api/profile/media/p-test-1', {'X-GeoCorp-Profile-Token': token, 'Origin': f'http://{host}'})[0] == 200
        assert request('GET', '/api/profile/media/p-test-1', {'X-GeoCorp-Profile-Token': token})[0] == 404
        assert request('DELETE', '/api/profile/media/p-test-1', {'X-GeoCorp-Profile-Token': token, 'Origin': f'http://{host}'})[0] == 200
    finally:
        server.shutdown(); server.server_close(); thread.join()
print('Profile host origin protection, conflict handling and explicit migration passed.')

# Exercise the actual CLI in a disposable project, not the repository volume.
import os
import shutil
import socket
import subprocess
with tempfile.TemporaryDirectory() as tmp:
    root = pathlib.Path(tmp)
    (root / 'sidecar').mkdir(); (root / 'dist').mkdir()
    for name in ('profile_store.py', 'geocorp_sidecar.py', 'geocorp_profile_host.py', 'profile_bootstrap.js'):
        shutil.copy(pathlib.Path('sidecar') / name, root / 'sidecar' / name)
    (root / 'dist' / 'index.html').write_text('<html><head></head><body></body></html>', encoding='utf-8')
    source = root / 'snapshot.json'
    source.write_text(json.dumps({'format': 'geocorp-local-record-snapshot', 'version': 1, 'entries': {'geocorp.records.v1': 'cli-data'}}), encoding='utf-8')
    sock = socket.socket(); sock.bind(('127.0.0.1', 0)); port = sock.getsockname()[1]; sock.close()
    host = subprocess.Popen([sys.executable, '-u', str(root / 'sidecar' / 'geocorp_profile_host.py'), '--port', str(port), '--import-records', str(source)], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        first = host.stdout.readline()
        second = host.stdout.readline()
        assert 'imported and verified' in first.lower(), first
        assert 'geocorp-profile.sqlite3' in second, second
        assert open_project_profile(root).read() == (1, {'geocorp.records.v1': 'cli-data'})
    finally:
        host.terminate(); host.wait(timeout=10)
    retry = subprocess.run([sys.executable, str(root / 'sidecar' / 'geocorp_profile_host.py'), '--port', str(port), '--import-records', str(source)], capture_output=True, text=True, timeout=10)
    assert retry.returncode != 0 and 'not new and empty' in retry.stderr
    assert open_project_profile(root).read() == (1, {'geocorp.records.v1': 'cli-data'})
print('Project host CLI migration and reopen safeguards passed.')
