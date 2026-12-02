"""Starts the model server (8002) and the app's try-on backend (8001) on this computer only.

A new random key is made every start and shared by the two servers, so no key file is needed.
"""
import os
import secrets
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
# The app's own copy, which has Anna's garment-category change (the read-only clone doesn't).
BACKEND = HERE.parents[1] / 'fitcheck-local' / 'services' / 'tryon'
env = {**os.environ, 'MODEL_API_KEY': secrets.token_urlsafe(32), 'MODEL_API_URL': 'http://127.0.0.1:8002',
       'MODEL_API_SUPPORTS_CATEGORY': 'true',
       'PYTHONDONTWRITEBYTECODE': '1', 'PYTHONWARNINGS': 'ignore', 'PYTHONUNBUFFERED': '1'}


LAN = '0.0.0.0' if '--wifi' in sys.argv else '127.0.0.1'   # with --wifi, only the app's try-on backend, never the model server


def serve(folder, target, port, host='127.0.0.1'):
    return subprocess.Popen([sys.executable, '-m', 'uvicorn', target, '--app-dir', str(folder),
                             '--host', host, '--port', str(port)], cwd=folder, env=env)


children = [serve(HERE, 'model_server:app', 8002), serve(BACKEND, 'app.main:app', 8001, LAN)]
try:
    while all(c.poll() is None for c in children):
        try:
            children[0].wait(timeout=2)
        except subprocess.TimeoutExpired:
            pass
except KeyboardInterrupt:
    pass
finally:
    for child in children:
        child.terminate()
