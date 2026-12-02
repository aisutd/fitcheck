"""Removes the background from a clothing photo, for FitCheck's garments. Listens on this PC only (port 5070)."""
import base64
import io
import threading

import numpy as np
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image

import cutout

Image.MAX_IMAGE_PIXELS = 60_000_000
app = FastAPI()
app.add_middleware(CORSMiddleware, allow_origins=['http://localhost:8081', 'http://127.0.0.1:8081'], allow_methods=['POST'], allow_headers=['*'])
busy = threading.Semaphore(2)


def main_color(rgba):
    a = np.asarray(rgba)
    px = a[a[..., 3] > 240][:, :3].astype('f4')
    if len(px) < 50:
        return ''
    px = px[np.random.RandomState(0).choice(len(px), min(4000, len(px)), replace=False)]
    bins, inv, counts = np.unique((px // 32).astype(int), axis=0, return_inverse=True, return_counts=True)
    r, g, b = np.median(px[inv.ravel() == counts.argmax()], 0).astype(int)
    return f'#{r:02X}{g:02X}{b:02X}'


@app.get('/health')
def health():
    return {'ok': True}


@app.post('/cutout')
def make(photo: UploadFile = File(...)):
    data = photo.file.read(8 * 1024 * 1024 + 1)
    if len(data) > 8 * 1024 * 1024:
        raise HTTPException(413, 'That photo is too large.')
    try:
        image = Image.open(io.BytesIO(data)); image.load()
    except Exception as error:
        raise HTTPException(400, 'That photo could not be opened.') from error
    with busy:
        garment, info = cutout.cut(image)
    if garment is None or not info['ok']:
        return {'ok': False, 'reason': info.get('reason', 'No garment was found.')}
    return {'ok': True, 'image': base64.b64encode(cutout.webp(garment)).decode(), 'width': garment.width, 'height': garment.height, 'color': main_color(garment)}


if __name__ == '__main__':
    import uvicorn
    cutout.session()
    uvicorn.run(app, host='127.0.0.1', port=5070, log_level='warning')
