"""Runs fitcheck/services/recognition/server.py unchanged, with the combined tagger."""
import sys

import combined

combined.install()
from server import app  # noqa: E402

if __name__ == '__main__':
    # Off unless started with --wifi, which lets an iPhone or simulator on the same Wi-Fi reach this server.
    app.run(host='0.0.0.0' if '--wifi' in sys.argv else '127.0.0.1', port=5050)
