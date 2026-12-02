"""Local version of ../api/model_api.py: same /health and /generate."""
import os
import secrets
from io import BytesIO

import torch
from fastapi import FastAPI, File, Form, Header, HTTPException, Response, UploadFile

from local_tryon import LocalTryOn

KEY = os.environ['MODEL_API_KEY']
app = FastAPI()
model = LocalTryOn()


@app.get('/health')
def health():
    return {'status': 'healthy', 'model_loaded': True, 'gpu': torch.cuda.get_device_name(0)}


@app.post('/generate')
def generate(person: UploadFile = File(...), garment: UploadFile = File(...), description: str = Form('a shirt'),
             steps: int = Form(30, ge=1, le=50), seed: int = Form(42), x_api_key: str = Header(default='')):
    if not secrets.compare_digest(x_api_key, KEY):
        raise HTTPException(401, 'Unauthorized')
    # Photos stay in memory; nothing is saved to disk by this server.
    try:
        image = model(BytesIO(person.file.read()), BytesIO(garment.file.read()), description, steps, seed)
    except ValueError as error:
        raise HTTPException(422, str(error))
    buffer = BytesIO()
    image.save(buffer, format='PNG')
    return Response(buffer.getvalue(), media_type='image/png')
