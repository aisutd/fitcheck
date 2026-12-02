"""Same /health, /predict and /predict-batch as Ashish's ml/service.py, using the new model.

Adds held-out results and women's/men's/children's clothing gaps, so the screen reports measured evidence.
"""
import io
import json
from pathlib import Path

import torch
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from PIL import Image, UnidentifiedImageError

from app_photos import prepare
from evaluate_fair import load_model
from fairdata import ATTRIBUTES, TASKS

HERE = Path(__file__).resolve().parent
NAME = 'FitCheck Fairness (FashionCLIP, second-hand garments)'
IN_CATEGORY = {'Tops': {'t-shirt', 'shirt', 'blouse', 'sweater'}, 'Bottoms': {'pants', 'jeans', 'shorts', 'skirt'}, 'Dresses': {'dress'},
               'Outerwear': {'jacket', 'coat', 'hoodie'}}
report = json.loads((HERE / 'fair_report.json').read_text())
model = load_model()
app = FastAPI(title=NAME)
SCOPE = ("Clothing recognition on held-out second-hand garments, compared across women's, men's and children's clothing. "
         'The photos contain no people, so skin tone, body type and other personal characteristics are not measured.')


def evidence(prediction):
    groups = []
    for t in ATTRIBUTES:
        g = report['per_label'][t].get(prediction[t])
        if g:
            groups.append({'attribute': t, 'label': prediction[t], 'accuracy': round(100 * g['accuracy'], 2),
                           'attributeAccuracy': round(100 * report['new model'][t], 2), 'sampleCount': g['photos']})
    return {'source': 'Second-hand garment held-out test (6,470 photos)', 'overallAccuracy': round(100 * report['new model']['overall'], 2), 'groups': groups, 'scope': SCOPE}


def fairness():
    s = report['new model']
    return {'overallAccuracy': round(100 * s['overall'], 1), 'range95': [round(100 * v, 1) for v in s['overall_95_range']],
            'byWearer': {w: {'accuracy': round(100 * v['overall'], 1), 'photos': v['photos']} for w, v in s['wearer'].items()},
            'gapPoints': {t: round(100 * v, 1) for t, v in s['wearer_gap'].items()}, 'scope': SCOPE}


def run(images, ids):
    x = torch.cat([prepare(im) for im in images])
    with torch.inference_mode(), torch.autocast('cuda', dtype=torch.float16):
        a, b = model(x), model(x.flip(-1))
    p = {t: (((a[t] + b[t]) / 2).float() / report['temperatures'][t]).softmax(-1).cpu() for t in TASKS}
    out = []
    for n, name in enumerate(ids):
        r = {'id': name, 'modelName': NAME, 'confidences': {}}
        for t in TASKS:
            q = p[t][n].clone()
            if t == 'item':                                    # keep item consistent with category
                q[[k for k, l in enumerate(model.labels[t]) if l not in IN_CATEGORY[r['category']]]] = 0
            k = int(q.argmax())
            r[t] = model.labels[t][k]
            r['confidences'][t] = round(float(p[t][n][k]), 6)
        r['heldOutEvidence'], r['fairness'] = evidence(r), fairness()
        out.append(r)
    return out


def decode(data):
    if not data or len(data) > 8 * 1024 * 1024:
        raise HTTPException(400, 'Image must be between 1 byte and 8 MB.')
    try:
        return Image.open(io.BytesIO(data))
    except (UnidentifiedImageError, OSError):
        raise HTTPException(400, 'A valid JPG, PNG, or WebP image is required.')


@app.get('/health')
def health():
    return {'ready': True, 'modelName': NAME, 'attributes': list(ATTRIBUTES), 'device': 'cuda', 'fairness': fairness(), 'error': None}


@app.post('/predict')
def predict(image: UploadFile = File(...)):
    return run([decode(image.file.read())], ['upload'])[0]


@app.post('/predict-batch')
def predict_batch(ids: str = Form(...), images: list[UploadFile] = File(...)):
    names = json.loads(ids)
    if not isinstance(names, list) or len(names) != len(images) or len(images) > 10:
        raise HTTPException(400, 'Supply 1-10 IDs matching the uploaded images.')
    return {'predictions': run([decode(i.file.read()) for i in images], [str(n) for n in names])}
