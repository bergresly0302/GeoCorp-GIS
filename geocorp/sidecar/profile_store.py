"""Transactional on-disk record profile for the local project-volume host.

Values are opaque strings so records from older app versions are not silently
normalized or discarded. Browser data is imported only by explicit host action.
"""
import os
import pathlib
import sqlite3
import uuid

PROFILE_FILENAME = 'geocorp-profile.sqlite3'
FORMAT = 'geocorp-record-profile-v1'
MAX_KEY = 512
MAX_VALUE_BYTES = 64 * 1024 * 1024
MAX_PROFILE_BYTES = 256 * 1024 * 1024
MAX_ENTRIES = 10000


class ProfileError(Exception):
    """Profile is invalid, unavailable, or cannot be written."""


class ProfileConflict(ProfileError):
    """The profile was changed by another writer; reload before retrying."""


def _valid_entry(key, value):
    return (isinstance(key, str) and key.startswith('geocorp.') and
            key != 'geocorp.session.v1' and len(key) <= MAX_KEY and
            isinstance(value, str) and len(value.encode('utf-8')) <= MAX_VALUE_BYTES)


def _checked_entries(entries):
    if not isinstance(entries, dict) or len(entries) > MAX_ENTRIES:
        raise ProfileError('Invalid profile entries')
    total = 0
    try:
        for key, value in entries.items():
            if not _valid_entry(key, value):
                raise ProfileError('Invalid profile entry')
            total += len(key.encode('utf-8')) + len(value.encode('utf-8'))
            if total > MAX_PROFILE_BYTES:
                raise ProfileError('Profile is too large')
    except UnicodeError as exc:
        raise ProfileError('Invalid profile text') from exc
    return entries


class ProfileStore:
    """One profile database; changes use an atomic, revision-checked transaction."""
    def __init__(self, folder):
        self.folder = pathlib.Path(folder).expanduser().resolve()
        self.path = self.folder / PROFILE_FILENAME

    def create(self):
        """Create only in an existing directory; never replace an existing file."""
        if not self.folder.is_dir():
            raise ProfileError('Choose an existing writable project folder')
        fd = None
        try:
            fd = os.open(self.path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            os.close(fd)
            fd = None
            with sqlite3.connect(self.path, timeout=5) as db:
                db.execute('PRAGMA synchronous=FULL')
                db.execute('BEGIN IMMEDIATE')
                db.execute('CREATE TABLE profile (id INTEGER PRIMARY KEY CHECK(id = 1), format TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision >= 0))')
                db.execute('CREATE TABLE entries (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
                db.execute('INSERT INTO profile VALUES (1, ?, 0)', (FORMAT,))
        except FileExistsError as exc:
            raise ProfileError('Profile already exists; it was not replaced') from exc
        except (OSError, sqlite3.Error) as exc:
            # Deliberately leave any partially created file in place for diagnosis;
            # never remove something that another process may have opened.
            raise ProfileError('Could not create profile; inspect the project folder before retrying') from exc
        finally:
            if fd is not None:
                os.close(fd)

    def _connect(self):
        db = None
        try:
            db = sqlite3.connect(self.path.as_uri() + '?mode=rw', uri=True, timeout=5, isolation_level=None)
            db.execute('PRAGMA synchronous=FULL')
            return db
        except (OSError, sqlite3.Error) as exc:
            if db is not None:
                db.close()
            raise ProfileError('Profile is unavailable') from exc

    @staticmethod
    def _revision(db):
        row = db.execute('SELECT format, revision FROM profile WHERE id = 1').fetchone()
        if not row or row[0] != FORMAT or not isinstance(row[1], int) or row[1] < 0:
            raise ProfileError('Unrecognized or damaged profile')
        return row[1]

    def identity(self):
        """Stable identifier for independent browser mirrors; never regenerate a bad identity."""
        db = self._connect()
        try:
            db.execute('BEGIN IMMEDIATE')
            self._revision(db)
            db.execute('CREATE TABLE IF NOT EXISTS volume_identity (id INTEGER PRIMARY KEY CHECK(id = 1), value TEXT NOT NULL)')
            rows = db.execute('SELECT id, value FROM volume_identity').fetchall()
            if not rows:
                value = uuid.uuid4().hex
                db.execute('INSERT INTO volume_identity VALUES (1, ?)', (value,))
            elif len(rows) == 1 and rows[0][0] == 1 and isinstance(rows[0][1], str) and len(rows[0][1]) == 32 and all(c in '0123456789abcdef' for c in rows[0][1]):
                value = rows[0][1]
            else:
                raise ProfileError('Invalid volume identity')
            db.commit()
            return value
        except sqlite3.Error as exc:
            raise ProfileError('Could not open volume identity') from exc
        finally:
            db.close()

    def current_revision(self):
        db = self._connect()
        try:
            return self._revision(db)
        except (sqlite3.Error, UnicodeError) as exc:
            raise ProfileError('Could not read profile') from exc
        finally:
            db.close()

    def read(self):
        db = self._connect()
        try:
            db.execute('BEGIN')
            revision = self._revision(db)
            entries = dict(db.execute('SELECT key, value FROM entries ORDER BY key').fetchall())
            _checked_entries(entries)
            db.commit()
            return revision, entries
        except (sqlite3.Error, UnicodeError) as exc:
            raise ProfileError('Could not read profile') from exc
        finally:
            db.close()

    def replace(self, expected_revision, entries):
        """Replace all values atomically only at the expected revision.

        The caller must have read and preserved all entries it wishes to retain.
        There is intentionally no last-writer-wins or automatic conflict retry.
        """
        if isinstance(expected_revision, bool) or not isinstance(expected_revision, int) or expected_revision < 0:
            raise ProfileError('Invalid expected revision')
        _checked_entries(entries)
        db = self._connect()
        try:
            db.execute('BEGIN IMMEDIATE')
            revision = self._revision(db)
            if revision != expected_revision:
                raise ProfileConflict('Profile changed elsewhere; no write was made')
            # Never erase malformed/unrecognized existing values on replace.
            _checked_entries(dict(db.execute('SELECT key, value FROM entries').fetchall()))
            if revision >= 2**53 - 1:
                raise ProfileError('Profile revision limit reached')
            db.execute('DELETE FROM entries')
            db.executemany('INSERT INTO entries (key, value) VALUES (?, ?)', sorted(entries.items()))
            db.execute('UPDATE profile SET revision = ? WHERE id = 1', (revision + 1,))
            db.commit()
            return revision + 1
        except sqlite3.Error as exc:
            raise ProfileError('Could not save profile; no change was committed') from exc
        finally:
            db.close()  # closing rolls back any uncommitted transaction

    def change(self, expected_revision, key, value):
        """Atomically change one entry. None deletes it; stale revisions fail."""
        if isinstance(expected_revision, bool) or not isinstance(expected_revision, int) or expected_revision < 0:
            raise ProfileError('Invalid expected revision')
        _checked_entries({key: '' if value is None else value})
        db = self._connect()
        try:
            db.execute('BEGIN IMMEDIATE')
            revision = self._revision(db)
            if revision != expected_revision:
                raise ProfileConflict('Profile changed elsewhere; no write was made')
            if revision >= 2**53 - 1:
                raise ProfileError('Profile revision limit reached')
            count, size = db.execute('SELECT COUNT(*), COALESCE(SUM(length(CAST(key AS BLOB)) + length(CAST(value AS BLOB))), 0) FROM entries').fetchone()
            old = db.execute('SELECT value FROM entries WHERE key = ?', (key,)).fetchone()
            if old is not None:
                size -= len(key.encode('utf-8')) + len(old[0].encode('utf-8'))
            elif value is not None:
                count += 1
            if value is not None:
                size += len(key.encode('utf-8')) + len(value.encode('utf-8'))
            if count > MAX_ENTRIES or size > MAX_PROFILE_BYTES:
                raise ProfileError('Profile is too large')
            if value is None:
                db.execute('DELETE FROM entries WHERE key = ?', (key,))
            else:
                db.execute('INSERT INTO entries (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', (key, value))
            db.execute('UPDATE profile SET revision = ? WHERE id = 1', (revision + 1,))
            db.commit()
            return revision + 1
        except (sqlite3.Error, UnicodeError) as exc:
            raise ProfileError('Could not save profile; no change was committed') from exc
        finally:
            db.close()


def open_project_profile(project_root):
    """Open the managed project volume, creating its profile only if absent.

    The future local host supplies its own project root; no Windows picker or
    OS-selected user directory is involved. A present but invalid profile is
    always an error, never a reason to initialize a replacement.
    """
    try:
        root = pathlib.Path(project_root).expanduser().resolve(strict=True)
    except OSError as exc:
        raise ProfileError('Project root is unavailable') from exc
    if not root.is_dir():
        raise ProfileError('Project root is not a directory')
    folder = root / 'volume'
    try:
        folder.mkdir(exist_ok=True)
    except OSError as exc:
        raise ProfileError('Cannot create the project volume; check folder permissions') from exc
    if folder.resolve() != folder:
        raise ProfileError('Project volume must not redirect outside the project')
    store = ProfileStore(folder)
    if store.path.is_symlink():
        raise ProfileError('Profile file must not be a symbolic link')
    if not store.path.exists():
        try:
            store.create()
        except ProfileError:
            # If another process created it concurrently, validate rather than
            # replacing it; all other failures remain errors.
            if not store.path.is_file():
                raise
    store.read()
    return store
