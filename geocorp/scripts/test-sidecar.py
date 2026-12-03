import importlib.util
import pathlib
import sqlite3
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer

spec = importlib.util.spec_from_file_location('sidecar', pathlib.Path('sidecar/geocorp_sidecar.py'))
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)

class SidecarTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = pathlib.Path(self.temp.name) / 'selected.mbtiles'
        with sqlite3.connect(self.path) as db:
            db.executescript('CREATE TABLE metadata (name TEXT, value TEXT); CREATE TABLE tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB); CREATE INDEX tile_index ON tiles(zoom_level,tile_column,tile_row);')
            db.executemany('INSERT INTO metadata VALUES (?,?)', [('name','Selected map'),('format','png'),('minzoom','0'),('maxzoom','1'),('bounds','-10,-10,10,10')])
            db.execute('INSERT INTO tiles VALUES (1,0,1,?)', (b'\x89PNG\r\n\x1a\ncontent',))
        self.layer = mod.inspect_map(self.path)
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), mod.make_handler(self.path, self.layer))
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True); self.thread.start()
    def tearDown(self):
        self.server.shutdown(); self.server.server_close(); self.thread.join(); self.temp.cleanup()
    def request(self, path, headers=None):
        conn = HTTPConnection('127.0.0.1', self.server.server_port, timeout=3)
        conn.request('GET', path, headers=headers or {})
        response = conn.getresponse(); body = response.read(); status = response.status; headers = dict(response.getheaders()); conn.close()
        return status, body, headers
    def test_tiles_and_guards(self):
        status, data, headers = self.request(f'/api/sidecar/tile/{self.layer["id"]}/1/0/0')
        self.assertEqual(status, 200); self.assertTrue(data.startswith(b'\x89PNG')); self.assertEqual(headers['Cache-Control'], 'no-store')
        self.assertEqual(self.request(f'/api/sidecar/tile/{self.layer["id"]}/1/0/1')[0], 404)
        self.assertEqual(self.request(f'/api/sidecar/tile/{self.layer["id"]}/44/0/0')[0], 404)
        self.assertEqual(self.request('/api/sidecar/layer', {'Host': 'evil.example'})[0], 403)
        self.assertEqual(self.request('/api/sidecar/layer', {'Origin': 'https://evil.example'})[0], 403)
        self.assertEqual(self.request('/api/sidecar/layer', {'Sec-Fetch-Site': 'cross-site'})[0], 403)
        self.assertEqual(self.request('/api/sidecar/../../selected.mbtiles')[0], 404)
        self.assertNotIn(str(self.path).encode(), self.request('/api/sidecar/layer')[1])
        self.assertEqual(self.request('/api/sidecar/anything')[0], 404)
        self.assertEqual(self.request('/api/sidecar/tile/sidecar-000000000000000000000000/1/0/0')[0], 404)
    def test_changed_map_is_rejected(self):
        with self.path.open('ab') as file: file.write(b'x')
        self.assertEqual(self.request('/api/sidecar/layer')[0], 503)
        self.assertEqual(self.request(f'/api/sidecar/tile/{self.layer["id"]}/1/0/0')[0], 503)
        self.assertNotEqual(mod.inspect_map(self.path)['id'], self.layer['id'])
    def test_refuses_unindexed(self):
        with sqlite3.connect(self.path) as db: db.execute('DROP INDEX tile_index')
        with self.assertRaisesRegex(ValueError, 'index is required'): mod.inspect_map(self.path)
    def test_refuses_vector_format(self):
        with sqlite3.connect(self.path) as db: db.execute("UPDATE metadata SET value='pbf' WHERE name='format'")
        with self.assertRaisesRegex(ValueError, 'raster MBTiles'): mod.inspect_map(self.path)

if __name__ == '__main__': unittest.main()
