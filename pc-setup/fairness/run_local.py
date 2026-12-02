"""Starts the fairness model (8010) and Ashish's backend (8787) on this PC only (--wifi also answers the same Wi-Fi). No Gemini, no keys."""
import os
import socket
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
BACKEND = HERE.parent / 'AI-bias-Rating' / 'backend'


def lan_address():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(('192.0.2.1', 9))          # picks the Wi-Fi address; nothing is sent
            return s.getsockname()[0]
        except OSError:
            return '127.0.0.1'


LOOPBACK = [] if '--wifi' in sys.argv else ['-r', str(HERE.parents[1] / 'hosting' / 'loopback.cjs')]
ORIGINS = ','.join(f'http://{h}:{p}' for h in ('localhost', '127.0.0.1', lan_address()) for p in (8081, 8090))
env = {**os.environ, 'ALLOWED_ORIGINS': ORIGINS, 'PYTHONDONTWRITEBYTECODE': '1', 'PYTHONWARNINGS': 'ignore', 'PYTHONUNBUFFERED': '1', 'AI_PROVIDER': 'custom',
       'CUSTOM_MODEL_URL': 'http://127.0.0.1:8010', 'ALLOW_GEMINI_FALLBACK': 'false', 'PORT': '8787', 'GEMINI_API_KEY': ''}
children = [subprocess.Popen([sys.executable, '-m', 'uvicorn', 'service_fair:app', '--app-dir', str(HERE), '--host', '127.0.0.1', '--port', '8010'], env=env),
            subprocess.Popen(['node', *LOOPBACK, 'src/index.js'], cwd=BACKEND, env=env)]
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
