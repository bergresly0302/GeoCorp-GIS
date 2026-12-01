import concurrent.futures
import pathlib
import sqlite3
import subprocess
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / 'sidecar'))
from profile_store import ProfileStore, ProfileError, ProfileConflict, PROFILE_FILENAME, open_project_profile


def expect(error, action):
    try:
        action()
    except error:
        return
    raise AssertionError(f'Expected {error.__name__}')


with tempfile.TemporaryDirectory() as tmp:
    store = ProfileStore(tmp)
    expect(ProfileError, store.read)
    store.create()
    assert store.read() == (0, {})
    values = {'geocorp.records.v1': '{"companies":[{"name":"Example"}]}',
              'geocorp.local-audit.v1': 'history', 'geocorp.unknown.v2': 'opaque data'}
    assert store.replace(0, values) == 1
    assert ProfileStore(tmp).read() == (1, values)
    expect(ProfileError, store.create)
    expect(ProfileConflict, lambda: store.replace(0, {'geocorp.records.v1': 'stale'}))
    expect(ProfileError, lambda: store.replace(1, {'geocorp.session.v1': 'session'}))
    expect(ProfileError, lambda: store.replace(1, {'other-app': 'x'}))
    expect(ProfileError, lambda: store.replace(1, {'geocorp.invalid': '\ud800'}))
    assert store.read() == (1, values)
    def race(value):
        try:
            return store.replace(1, {'geocorp.records.v1': value})
        except ProfileConflict:
            return 'conflict'
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(race, ['one', 'two']))
    assert sorted(map(str, results)) == ['2', 'conflict']
    revision, saved = store.read()
    assert revision == 2 and saved['geocorp.records.v1'] in ['one', 'two']
    # A new process reads the same committed state.
    code = 'import sys; sys.path.insert(0, sys.argv[1]); from profile_store import ProfileStore; print(ProfileStore(sys.argv[2]).read()[0])'
    output = subprocess.check_output([sys.executable, '-c', code, str(pathlib.Path(__file__).resolve().parent.parent / 'sidecar'), tmp], text=True)
    assert output.strip() == '2'
    # A trigger failure halfway through replacement must roll back deletes/inserts.
    with sqlite3.connect(store.path) as db:
        db.execute("CREATE TRIGGER reject_bad BEFORE INSERT ON entries WHEN NEW.key = 'geocorp.z' BEGIN SELECT RAISE(ABORT, 'simulated disk failure'); END")
    expect(ProfileError, lambda: store.replace(2, {'geocorp.a': 'first', 'geocorp.z': 'fail'}))
    assert store.read() == (revision, saved)
    with sqlite3.connect(store.path) as db:
        db.execute("INSERT INTO entries VALUES ('unrecognized.key', 'preserve')")
    expect(ProfileError, lambda: store.replace(2, {}))
    with sqlite3.connect(store.path) as db:
        assert db.execute("SELECT value FROM entries WHERE key = 'unrecognized.key'").fetchone() == ('preserve',)
        db.execute("DELETE FROM entries WHERE key = 'unrecognized.key'")
        db.execute("UPDATE profile SET format = 'unknown'")
    expect(ProfileError, store.read)
    expect(ProfileError, lambda: store.replace(2, {}))
    expect(ProfileError, store.create)
    assert (pathlib.Path(tmp) / PROFILE_FILENAME).exists()

with tempfile.TemporaryDirectory() as tmp:
    path = pathlib.Path(tmp) / PROFILE_FILENAME
    path.write_bytes(b'not a database')
    store = ProfileStore(tmp)
    expect(ProfileError, store.read)
    expect(ProfileError, store.create)
    assert path.read_bytes() == b'not a database'

print('Profile creation, restart, conflicts, rollback and corruption checks passed.')

with tempfile.TemporaryDirectory() as tmp:
    project = pathlib.Path(tmp)
    managed = open_project_profile(project)
    assert managed.path == project / 'volume' / PROFILE_FILENAME
    identity = managed.identity()
    assert len(identity) == 32 and open_project_profile(project).identity() == identity
    assert managed.replace(0, {'geocorp.records.v1': 'stored'}) == 1
    assert open_project_profile(project).read() == (1, {'geocorp.records.v1': 'stored'})
    with sqlite3.connect(managed.path) as db:
        db.execute("UPDATE profile SET format = 'unknown'")
    expect(ProfileError, lambda: open_project_profile(project))
    with sqlite3.connect(managed.path) as db:
        assert db.execute('SELECT value FROM entries').fetchone() == ('stored',)
print('Managed project volume creation and invalid-profile preservation passed.')

with tempfile.TemporaryDirectory() as tmp:
    store = open_project_profile(tmp)
    assert store.change(0, 'geocorp.records.v1', 'company') == 1
    assert store.change(1, 'geocorp.local-audit.v1', 'history') == 2
    expect(ProfileConflict, lambda: store.change(1, 'geocorp.records.v1', 'stale'))
    assert store.read() == (2, {'geocorp.local-audit.v1': 'history', 'geocorp.records.v1': 'company'})
    assert store.change(2, 'geocorp.local-audit.v1', None) == 3
    assert store.read() == (3, {'geocorp.records.v1': 'company'})
    with sqlite3.connect(store.path) as db:
        db.execute("CREATE TRIGGER reject_update BEFORE UPDATE ON entries WHEN NEW.key = 'geocorp.records.v1' BEGIN SELECT RAISE(ABORT, 'simulated failure'); END")
    expect(ProfileError, lambda: store.change(3, 'geocorp.records.v1', 'not saved'))
    assert store.read() == (3, {'geocorp.records.v1': 'company'})
print('Incremental profile writes and stale-write rejection passed.')
