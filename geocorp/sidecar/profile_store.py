"""Transactional on-disk record profile for the local project-volume host.

Values are opaque strings so records from older app versions are not silently
normalized or discarded. Browser data is imported only by explicit host action.
"""
import os
import pathlib
import re
import sqlite3
import uuid

PROFILE_FILENAME = 'geocorp-profile.sqlite3'
FORMAT = 'geocorp-record-profile-v1'
MAX_KEY = 512
MAX_VALUE_BYTES = 64 * 1024 * 1024
MAX_PROFILE_BYTES = 256 * 1024 * 1024
MAX_ENTRIES = 10000
# Photo bytes live in their own table so the registry text stays small. The
# per-image cap is generous (the app uploads at most 2.5 MiB); the total is
# bounded only by the project disk, with a safety valve against runaway fills.
MAX_MEDIA_BYTES = 64 * 1024 * 1024
MAX_MEDIA_TOTAL_BYTES = 16 * 1024 * 1024 * 1024
MEDIA_ID_RE = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$')
MEDIA_MIME_RE = re.compile(r'^image/[a-z0-9.+-]{1,40}$')
MEDIA_SCHEMA = 'CREATE TABLE IF NOT EXISTS media (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL)'
# Synchronization: the profile revision at which each key last changed. Rows
# are kept after a key is deleted (tombstones) so every connected tab or device
# can learn about deletions from the change feed. Profiles created by older
# versions start without this table; keys it does not list have revision 0.
KEY_REVISIONS_SCHEMA = 'CREATE TABLE IF NOT EXISTS key_revisions (key TEXT PRIMARY KEY, revision INTEGER NOT NULL)'


class ProfileError(Exception):
    """Profile is invalid, unavailable, or cannot be written."""


class ProfileConflict(ProfileError):
    """The profile was changed by another writer; reload before retrying."""


class KeyConflict(ProfileConflict):
    """One key was changed by another writer since the caller last read it.

    Carries the current value and key revision so the caller can merge its own
    change with the newer value and retry, instead of reloading everything.
    """
    def __init__(self, key, value, key_revision, revision):
        super().__init__('Entry changed elsewhere; no write was made')
        self.key = key
        self.value = value
        self.key_revision = key_revision
        self.revision = revision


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

    @staticmethod
    def _has_key_revisions(db):
        return db.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'key_revisions'").fetchone() is not None

    @staticmethod
    def _key_revision(db, key):
        row = db.execute('SELECT revision FROM key_revisions WHERE key = ?', (key,)).fetchone()
        return row[0] if row else 0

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
            old_entries = dict(db.execute('SELECT key, value FROM entries').fetchall())
            db.execute('DELETE FROM entries')
            db.executemany('INSERT INTO entries (key, value) VALUES (?, ?)', sorted(entries.items()))
            db.execute(KEY_REVISIONS_SCHEMA)
            changed = [key for key in set(old_entries) | set(entries) if old_entries.get(key) != entries.get(key)]
            db.executemany('INSERT INTO key_revisions (key, revision) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET revision = excluded.revision',
                           [(key, revision + 1) for key in sorted(changed)])
            db.execute('UPDATE profile SET revision = ? WHERE id = 1', (revision + 1,))
            db.commit()
            return revision + 1
        except sqlite3.Error as exc:
            raise ProfileError('Could not save profile; no change was committed') from exc
        finally:
            db.close()  # closing rolls back any uncommitted transaction

    @staticmethod
    def _apply_change(db, revision, key, value):
        """Write one entry inside an open IMMEDIATE transaction; returns the new revision."""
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
        db.execute(KEY_REVISIONS_SCHEMA)
        db.execute('INSERT INTO key_revisions (key, revision) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET revision = excluded.revision', (key, revision + 1))
        db.execute('UPDATE profile SET revision = ? WHERE id = 1', (revision + 1,))
        return revision + 1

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
            new_revision = self._apply_change(db, revision, key, value)
            db.commit()
            return new_revision
        except (sqlite3.Error, UnicodeError) as exc:
            raise ProfileError('Could not save profile; no change was committed') from exc
        finally:
            db.close()

    def change_key(self, key, base_key_revision, value):
        """Change one entry only if nobody else changed *that key* since base.

        Unlike change(), writes to other keys by other tabs or devices do not
        cause a conflict. On a real conflict the current value is returned in
        KeyConflict so the caller can merge and retry. Returns
        (profile_revision, key_revision); both equal the new profile revision.
        """
        if isinstance(base_key_revision, bool) or not isinstance(base_key_revision, int) or base_key_revision < 0:
            raise ProfileError('Invalid base revision')
        _checked_entries({key: '' if value is None else value})
        db = self._connect()
        try:
            db.execute('BEGIN IMMEDIATE')
            revision = self._revision(db)
            current = self._key_revision(db, key) if self._has_key_revisions(db) else 0
            if current != base_key_revision:
                old = db.execute('SELECT value FROM entries WHERE key = ?', (key,)).fetchone()
                raise KeyConflict(key, None if old is None else old[0], current, revision)
            new_revision = self._apply_change(db, revision, key, value)
            db.commit()
            return new_revision, new_revision
        except (sqlite3.Error, UnicodeError) as exc:
            raise ProfileError('Could not save profile; no change was committed') from exc
        finally:
            db.close()

    def read_with_revisions(self):
        """(revision, entries, key_revisions) in one consistent read."""
        db = self._connect()
        try:
            db.execute('BEGIN')
            revision = self._revision(db)
            entries = dict(db.execute('SELECT key, value FROM entries ORDER BY key').fetchall())
            _checked_entries(entries)
            key_revisions = {key: 0 for key in entries}
            if self._has_key_revisions(db):
                for key, rev in db.execute('SELECT key, revision FROM key_revisions'):
                    if key in entries:
                        key_revisions[key] = rev
            db.commit()
            return revision, entries, key_revisions
        except (sqlite3.Error, UnicodeError) as exc:
            raise ProfileError('Could not read profile') from exc
        finally:
            db.close()

    def changes_since(self, since):
        """Entries changed after profile revision `since`, including deletions.

        Returns (revision, changes, key_revisions) where changes maps each key to
        its current value or None when it was deleted. If `since` is ahead of the
        profile (the caller saw a different volume), every entry is returned.
        """
        if isinstance(since, bool) or not isinstance(since, int) or since < 0:
            raise ProfileError('Invalid revision')
        db = self._connect()
        try:
            db.execute('BEGIN')
            revision = self._revision(db)
            changes, key_revisions = {}, {}
            if since > revision:
                for key, value in db.execute('SELECT key, value FROM entries'):
                    changes[key] = value
                    key_revisions[key] = 0
                if self._has_key_revisions(db):
                    for key, rev in db.execute('SELECT key, revision FROM key_revisions'):
                        if key in changes: key_revisions[key] = rev
            elif since < revision and self._has_key_revisions(db):
                rows = db.execute('SELECT k.key, k.revision, e.value FROM key_revisions k LEFT JOIN entries e ON e.key = k.key WHERE k.revision > ? ORDER BY k.revision', (since,))
                for key, rev, value in rows:
                    changes[key] = value
                    key_revisions[key] = rev
            db.commit()
            return revision, changes, key_revisions
        except (sqlite3.Error, UnicodeError) as exc:
            raise ProfileError('Could not read profile changes') from exc
        finally:
            db.close()


    def _media_db(self):
        """Open the profile with the media table ensured and a write lock held.

        The transaction is left open so the caller's checks and writes commit
        atomically; closing without a commit rolls everything back.
        """
        db = self._connect()
        try:
            db.execute('BEGIN IMMEDIATE')
            self._revision(db)
            db.execute(MEDIA_SCHEMA)
            return db
        except sqlite3.Error as exc:
            db.close()
            raise ProfileError('Could not open media storage') from exc

    @staticmethod
    def _check_media_id(media_id):
        if not isinstance(media_id, str) or not MEDIA_ID_RE.match(media_id):
            raise ProfileError('Invalid media id')

    def put_media(self, media_id, mime, blob):
        """Store one image beside the profile; replaces the same id atomically."""
        self._check_media_id(media_id)
        if not isinstance(mime, str) or not MEDIA_MIME_RE.match(mime):
            raise ProfileError('Invalid media type')
        if not isinstance(blob, (bytes, bytearray)) or not blob:
            raise ProfileError('Invalid media data')
        blob = bytes(blob)
        if len(blob) > MAX_MEDIA_BYTES:
            raise ProfileError('Media is too large')
        db = self._media_db()
        try:
            old = db.execute('SELECT length(data) FROM media WHERE id = ?', (media_id,)).fetchone()
            total = db.execute('SELECT COALESCE(SUM(length(data)), 0) FROM media').fetchone()[0]
            total -= old[0] if old else 0
            if total + len(blob) > MAX_MEDIA_TOTAL_BYTES:
                raise ProfileError('Media storage is full')
            db.execute('INSERT OR REPLACE INTO media (id, mime, data) VALUES (?, ?, ?)', (media_id, mime, blob))
            db.commit()
        except sqlite3.Error as exc:
            raise ProfileError('Could not save media; no change was committed') from exc
        finally:
            db.close()

    def get_media(self, media_id):
        """Return (mime, bytes) or None. Missing media is not an error."""
        self._check_media_id(media_id)
        db = self._media_db()
        try:
            row = db.execute('SELECT mime, data FROM media WHERE id = ?', (media_id,)).fetchone()
            return None if row is None else (row[0], bytes(row[1]))
        except sqlite3.Error as exc:
            raise ProfileError('Could not read media') from exc
        finally:
            db.close()

    def delete_media(self, media_id):
        """Remove one image; returns whether it existed. Best-effort cleanup."""
        self._check_media_id(media_id)
        db = self._media_db()
        try:
            existed = db.execute('SELECT 1 FROM media WHERE id = ?', (media_id,)).fetchone() is not None
            db.execute('DELETE FROM media WHERE id = ?', (media_id,))
            db.commit()
            return existed
        except sqlite3.Error as exc:
            raise ProfileError('Could not delete media') from exc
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
