"""Local version of ../api/model_api.py: same /health and /generate, plus an optional garment category.

category takes the app's labels (Anna's garment-category tagging) or IDM-VTON's own area names:
  tops, outerwear, unknown -> upper_body    bottoms -> lower_body    dresses, suits -> dresses
Shoes and accessories are refused: IDM-VTON has no mask for feet or bags.
"""
import os
import secrets
from io import BytesIO

import torch
from fastapi import FastAPI, File, Form, Header, HTTPException, Response, UploadFile

from local_tryon import LocalTryOn

KEY = os.environ['MODEL_API_KEY']
AREA = {'tops': 'upper_body', 'outerwear': 'upper_body', 'unknown': 'upper_body', 'bottoms': 'lower_body',
        'dresses': 'dresses', 'suits': 'dresses', 'upper_body': 'upper_body', 'lower_body': 'lower_body'}
NOT_YET = {'shoes', 'accessories'}
app = FastAPI()
model = LocalTryOn()


@app.get('/health')
def health():
    return {'status': 'healthy', 'model_loaded': True, 'gpu': torch.cuda.get_device_name(0),
            'categories': sorted(AREA), 'not_supported': sorted(NOT_YET)}


@app.post('/generate')
def generate(person: UploadFile = File(...), garment: UploadFile = File(...), description: str = Form('a shirt'),
             steps: int = Form(30, ge=1, le=50), seed: int = Form(42), category: str = Form('unknown', max_length=20),
             x_api_key: str = Header(default='')):
    if not secrets.compare_digest(x_api_key, KEY):
        raise HTTPException(401, 'Unauthorized')
    category = category.strip().lower()
    if category in NOT_YET:
        raise HTTPException(400, 'Try on works for tops, jackets, pants, skirts, shorts and dresses. Shoes and accessories aren’t supported yet.')
    if category not in AREA:
        raise HTTPException(400, f'Unknown category. Use one of: {", ".join(sorted(AREA))}.')
    # Photos stay in memory; nothing is saved to disk by this server.
    try:
        image = model(BytesIO(person.file.read()), BytesIO(garment.file.read()), description, steps, seed, AREA[category])
    except ValueError as error:
        raise HTTPException(422, str(error))
    buffer = BytesIO()
    image.save(buffer, format='PNG')
    return Response(buffer.getvalue(), media_type='image/png')
