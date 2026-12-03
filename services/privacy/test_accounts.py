"""Offline checks for per-account data: each signed-in account sees only its own closet and photo.

Run with the privacy venv: .venv\\Scripts\\python test_accounts.py   (no Supabase calls; sign-in is stubbed)
"""
import os
from pathlib import Path
import tempfile

temporary = tempfile.mkdtemp(prefix='fitcheck-accounts-')
os.environ['ACTIVITY_DB_PATH'] = str(Path(temporary) / 'activity.sqlite3')
os.environ['ACCOUNT_STORAGE_PATH'] = str(Path(temporary) / 'accounts')
os.environ['PHOTO_STORAGE_PATH'] = str(Path(temporary) / 'photos')
os.environ.setdefault('EXPO_PUBLIC_SUPABASE_URL', 'https://example.invalid')
os.environ.setdefault('EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'test')

from fastapi.testclient import TestClient  # noqa: E402
import server  # noqa: E402

ALICE = '11111111-1111-4111-8111-111111111111'
BOB = '22222222-2222-4222-8222-222222222222'
current = {'id': ALICE}
server.app.dependency_overrides[server.verified_user] = lambda: current['id']
JPEG = b'\xff\xd8\xff\xe0' + b'0' * 200

with TestClient(server.app) as client:
    assert client.get('/account/data').json() == {'data': None, 'has_photo': False}
    closet = {'username': 'alice', 'wardrobe': {'mode': 'personal', 'personalItems': [{'id': 'a'}]}, 'profile': None}
    assert client.post('/account/data', json=closet).status_code == 200
    assert client.get('/account/data').json()['data'] == closet
    assert client.post('/account/data', json={'other': 1}).status_code == 400, 'unknown keys are refused'
    assert client.post('/account/photo', content=b'not an image').status_code == 400
    assert client.post('/account/photo', content=JPEG).status_code == 200
    photo = client.get('/account/photo')
    assert photo.status_code == 200 and photo.content == JPEG and photo.headers['cache-control'] == 'no-store'
    assert client.get('/account/data').json()['has_photo'] is True

    current['id'] = BOB  # Another account sees nothing of Alice's.
    assert client.get('/account/data').json() == {'data': None, 'has_photo': False}
    assert client.get('/account/photo').status_code == 404

    current['id'] = ALICE
    assert client.delete('/account/photo').json() == {'deleted': True}
    assert client.get('/account/photo').status_code == 404
    assert server.app.state.accounts.delete_all(ALICE) is True
    assert client.get('/account/data').json()['data'] is None

    try:
        server.app.state.accounts.folder('../escape')
        raise AssertionError('path tricks must be refused')
    except ValueError:
        pass

print('Passed account data isolation, saved-photo type checks, unknown-key refusal, deletion and path-safety checks.')
