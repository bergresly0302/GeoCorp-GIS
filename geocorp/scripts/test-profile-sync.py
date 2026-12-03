"""Key-level revisions, change feed, presence and LAN host checks for sync."""
import concurrent.futures
import http.client
import json
import pathlib
import sys
import tempfile
import threading
from http.server import ThreadingHTTPServer

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / 'sidecar'))
from profile_store import ProfileStore, KeyConflict, ProfileConflict, ProfileError, open_project_profile  # noqa: E402
from geocorp_profile_host import make_handler  # noqa: E402


def expect(error, action):
    try:
        action()
    except error as exc:
        return exc
    raise AssertionError(f'Expected {error.__name__}')


with tempfile.TemporaryDirectory() as tmp:
    store = ProfileStore(tmp)
    store.create()
    # Legacy profile: keys written by replace() before any key-level write.
    store.replace(0, {'geocorp.a': 'one', 'geocorp.b': 'two'})
    revision, entries, key_revs = store.read_with_revisions()
    assert revision == 1 and entries == {'geocorp.a': 'one', 'geocorp.b': 'two'} and key_revs == {'geocorp.a': 1, 'geocorp.b': 1}

    # Writers to different keys never conflict with each other.
    assert store.change_key('geocorp.a', 1, 'A1') == (2, 2)
    assert store.change_key('geocorp.b', 1, 'B1') == (3, 3)
    # A stale writer to the same key gets the current value back to merge.
    conflict = expect(KeyConflict, lambda: store.change_key('geocorp.a', 1, 'stale'))
    assert (conflict.key, conflict.value, conflict.key_revision, conflict.revision) == ('geocorp.a', 'A1', 2, 3)
    assert isinstance(conflict, ProfileConflict)
    assert store.read()[1]['geocorp.a'] == 'A1', 'conflicting write made no change'
    # Retrying from the returned key revision succeeds.
    assert store.change_key('geocorp.a', 2, 'A2') == (4, 4)

    # Change feed returns only newer keys, including deletions (tombstones).
    assert store.change_key('geocorp.b', 3, None) == (5, 5)
    rev, changes, revs = store.changes_since(3)
    assert rev == 5 and changes == {'geocorp.a': 'A2', 'geocorp.b': None} and revs == {'geocorp.a': 4, 'geocorp.b': 5}
    assert store.changes_since(5) == (5, {}, {})
    rev, changes, _ = store.changes_since(99)
    assert rev == 5 and changes == {'geocorp.a': 'A2'}, 'a client ahead of the volume receives a full snapshot'
    expect(ProfileError, lambda: store.changes_since(-1))
    expect(ProfileError, lambda: store.change_key('geocorp.a', True, 'x'))
    expect(ProfileError, lambda: store.change_key('other.key', 0, 'x'))

    # Legacy whole-profile revision writes still record key revisions.
    assert store.change(5, 'geocorp.c', 'C') == 6
    assert store.changes_since(5)[1] == {'geocorp.c': 'C'}

    # Concurrent writers on the same key: exactly one wins, no lost update.
    def race(value):
        try:
            return store.change_key('geocorp.race', 0, value)
        except KeyConflict:
            return 'conflict'
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(race, ['w1', 'w2', 'w3', 'w4']))
    assert results.count('conflict') == 3, results

with tempfile.TemporaryDirectory() as tmp:
    store = open_project_profile(tmp)
    token = 'test-token-123456'

    def serve(lan):
        server = ThreadingHTTPServer(('127.0.0.1', 0), make_handler(store, token, lan=lan))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return server

    def call(server, method, path, body=None, host=None, client=None, origin=True):
        port = server.server_port
        host = host or f'127.0.0.1:{port}'
        conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
        headers = {'Host': host, 'X-GeoCorp-Profile-Token': token}
        if origin and method != 'GET':
            headers['Origin'] = f'http://{host}'
        if client:
            headers['X-GeoCorp-Client'] = client
            headers['X-GeoCorp-Client-Label'] = 'Chrome · Test'
        data = None
        if body is not None:
            data = json.dumps(body)
            headers['Content-Type'] = 'application/json'
        conn.request(method, path, body=data, headers=headers)
        response = conn.getresponse()
        payload = response.read()
        conn.close()
        try:
            return response.status, json.loads(payload)
        except ValueError:
            return response.status, None

    server = serve(lan=False)
    status, snap = call(server, 'GET', '/api/profile/records')
    assert status == 200 and snap['keyRevisions'] == {} and snap['revision'] == 0
    status, reply = call(server, 'POST', '/api/profile/records', {'key': 'geocorp.records.v1', 'value': 'v1', 'base': 0})
    assert status == 200 and reply == {'revision': 1, 'keyRevision': 1}
    status, reply = call(server, 'POST', '/api/profile/records', {'key': 'geocorp.records.v1', 'value': 'stale', 'base': 0})
    assert status == 409 and reply['value'] == 'v1' and reply['keyRevision'] == 1 and reply['key'] == 'geocorp.records.v1'
    status, reply = call(server, 'POST', '/api/profile/records', {'key': 'geocorp.records.v1', 'value': 'x', 'base': 0, 'revision': 0})
    assert status == 400, 'mixed payloads are rejected'
    # Legacy revision-based writes keep their original meaning.
    status, reply = call(server, 'POST', '/api/profile/records', {'key': 'geocorp.other', 'value': 'o', 'revision': 0})
    assert status == 409
    status, reply = call(server, 'POST', '/api/profile/records', {'key': 'geocorp.other', 'value': 'o', 'revision': 1})
    assert status == 200 and reply == {'revision': 2}

    status, feed = call(server, 'GET', '/api/profile/changes?since=1', client='clientAAAA1')
    assert status == 200 and feed['changes'] == {'geocorp.other': 'o'} and feed['revision'] == 2
    status, feed = call(server, 'GET', '/api/profile/changes?since=2', client='clientBBBB2')
    assert feed['changes'] == {} and {c['id'] for c in feed['clients']} == {'clientAAAA1', 'clientBBBB2'}
    assert all(c['label'] == 'Chrome · Test' for c in feed['clients'])
    assert call(server, 'GET', '/api/profile/changes?since=-4')[0] == 400
    assert call(server, 'GET', '/api/profile/changes?since=0', client='bad id!')[0] == 400
    # Loopback-only host refuses IP-literal LAN hosts.
    assert call(server, 'GET', '/api/profile/changes?since=0', host=f'192.168.1.20:{server.server_port}')[0] == 403
    server.shutdown(); server.server_close()

    lan_server = serve(lan=True)
    port = lan_server.server_port
    assert call(lan_server, 'GET', '/api/profile/changes?since=0', host=f'192.168.1.20:{port}')[0] == 200
    status, _ = call(lan_server, 'POST', '/api/profile/records', {'key': 'geocorp.lan', 'value': 'ok', 'base': 0}, host=f'192.168.1.20:{port}')
    assert status == 200, 'same-origin LAN writes are accepted'
    # DNS names (rebinding), wrong ports, cross-origin writes and bad octets are refused.
    assert call(lan_server, 'GET', '/api/profile/changes?since=0', host=f'evil.example:{port}')[0] == 403
    assert call(lan_server, 'GET', '/api/profile/changes?since=0', host='192.168.1.20:1')[0] == 403
    assert call(lan_server, 'GET', '/api/profile/changes?since=0', host=f'999.1.1.1:{port}')[0] == 403
    status, _ = call(lan_server, 'POST', '/api/profile/records', {'key': 'geocorp.lan', 'value': 'x', 'base': 0}, host=f'192.168.1.20:{port}', origin=False)
    assert status == 403
    lan_server.shutdown(); lan_server.server_close()

print('Key-level sync revisions, change feed, presence and LAN host checks passed.')
