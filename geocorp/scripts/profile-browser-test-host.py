import pathlib
import secrets
import sys
from http.server import ThreadingHTTPServer
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / 'sidecar'))
from profile_store import open_project_profile
from geocorp_profile_host import make_handler
store = open_project_profile(sys.argv[1])
server = ThreadingHTTPServer(('127.0.0.1', int(sys.argv[2])), make_handler(store, sys.argv[3] if len(sys.argv) > 3 else secrets.token_urlsafe(32)))
print(server.server_port, flush=True)
try: server.serve_forever()
finally: server.server_close()
