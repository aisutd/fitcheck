"""Per-account app data: closet, quiz answers, saved looks and one saved photo of the person.

Each verified account gets its own folder named by its Supabase user ID. Nothing here is shared
between accounts, and every write is atomic so a crash never leaves half a file.
"""
import json
import os
from pathlib import Path
import re
import shutil
import tempfile

USER_ID = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
DATA_KEYS = {'wardrobe', 'quizDraft', 'profile', 'styleMemory', 'username'}
MAX_DATA = 24 * 1024 * 1024
MAX_PHOTO = 8 * 1024 * 1024


class AccountStore:
    def __init__(self, root: Path):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)

    def folder(self, user_id: str) -> Path:
        if not USER_ID.match(user_id or ''):
            raise ValueError('Unknown account.')
        return self.root / user_id

    def _write(self, path: Path, content: bytes):
        path.parent.mkdir(parents=True, exist_ok=True)
        handle, temporary = tempfile.mkstemp(dir=path.parent, prefix='.tmp-')
        try:
            with os.fdopen(handle, 'wb') as file:
                file.write(content)
            os.replace(temporary, path)
        except BaseException:
            Path(temporary).unlink(missing_ok=True)
            raise

    def read_data(self, user_id: str):
        path = self.folder(user_id) / 'data.json'
        if not path.exists():
            return None
        return json.loads(path.read_text('utf-8'))

    def write_data(self, user_id: str, data):
        if not isinstance(data, dict) or not data or set(data) - DATA_KEYS:
            raise ValueError('Unsupported account data.')
        content = json.dumps(data, separators=(',', ':')).encode('utf-8')
        if len(content) > MAX_DATA:
            raise ValueError('Your closet is too large to back up. Remove some photos and try again.')
        self._write(self.folder(user_id) / 'data.json', content)

    def photo_path(self, user_id: str) -> Path:
        return self.folder(user_id) / 'photo.jpg'

    def read_photo(self, user_id: str):
        path = self.photo_path(user_id)
        return path.read_bytes() if path.exists() else None

    def write_photo(self, user_id: str, content: bytes):
        if len(content) > MAX_PHOTO:
            raise ValueError('Choose a photo smaller than 8 MB.')
        # JPEG, PNG and WebP only.
        if not (content[:3] == b'\xff\xd8\xff' or content[:8] == b'\x89PNG\r\n\x1a\n' or (content[:4] == b'RIFF' and content[8:12] == b'WEBP')):
            raise ValueError('That photo type is not supported. Use a JPEG, PNG or WebP image.')
        self._write(self.photo_path(user_id), content)

    def delete_photo(self, user_id: str) -> bool:
        path = self.photo_path(user_id)
        if not path.exists():
            return False
        path.unlink()
        return True

    def delete_all(self, user_id: str) -> bool:
        # "Delete everything" must still finish for a sign-in that never had an account folder.
        if not USER_ID.match(user_id or ''):
            return False
        folder = self.folder(user_id)
        if not folder.exists():
            return False
        shutil.rmtree(folder)
        return True

    def photo_type(self, content: bytes) -> str:
        if content[:8] == b'\x89PNG\r\n\x1a\n':
            return 'image/png'
        if content[:4] == b'RIFF':
            return 'image/webp'
        return 'image/jpeg'
