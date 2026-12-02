"""FitCheck recognition = Steven's model + the stronger garment model in ../../Ashish/models.

The garment model answers category, item, color, design and material for clothing. Steven's model still
answers shoes and suits, fit, and fabrics the garment model never learned (leather, velvet, ...).
"""
import json
import math
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SERVICE = ROOT / 'fitcheck' / 'services' / 'recognition'
sys.dont_write_bytecode = True
for p in (str(ROOT / 'Ashish' / 'local-pc'), str(SERVICE)):
    if p not in sys.path:
        sys.path.insert(0, p)

import numpy as np
import torch
from PIL import Image, ImageOps
from dotenv import load_dotenv

load_dotenv(SERVICE / '.env.local')
import fashion_tagger
from classifiers import AttributePredictor, image_embedding
from fashion_labels import CATEGORY_LABELS, COLOR_LABELS, DESIGN_LABELS, MATERIAL_LABELS, allowed_labels, basic_prompt
from train_fair import MEAN, OUT, STD, FairModel
from transformers import CLIPVisionConfig, CLIPVisionModelWithProjection

IN_CATEGORY = {'Tops': {'t-shirt', 'shirt', 'blouse', 'sweater'}, 'Bottoms': {'pants', 'jeans', 'shorts', 'skirt'}, 'Dresses': {'dress'},
               'Outerwear': {'jacket', 'coat', 'hoodie'}}
KEEP_FABRIC = {'Leather', 'Suede', 'Velvet', 'Satin', 'Corduroy', 'Fleece', 'Rubber', 'Tweed', 'Metallic'}
FAMILY = {'Cotton': ['Cotton'], 'Denim': ['Denim'], 'Silk': ['Silk'], 'Wool': ['Wool'], 'Viscose': ['Other'], 'Synthetic': ['Polyester', 'Nylon', 'Synthetic']}
SHOES, SUITS = .5, .9
SHARE = .3                                       # how much of Steven's model to blend in (see tune_blend.py)
FAMILY_OF = {l: f for f, ls in FAMILY.items() for l in ls} | {'Jersey': 'Cotton', 'Cashmere': 'Wool', 'Spandex': 'Synthetic', 'Fleece': 'Synthetic'}


def softmax(v):
    v = np.asarray(v, dtype=float)
    e = np.exp(v - v.max())
    return e / e.sum()


class Combined:
    def __init__(self):
        labels = json.loads((OUT / 'labels.json').read_text())
        self.garment = FairModel(labels, CLIPVisionModelWithProjection(CLIPVisionConfig.from_pretrained(OUT)))
        self.garment.load_state_dict({k: v.float() if v.is_floating_point() else v for k, v in torch.load(OUT / 'model.pt', weights_only=True, map_location='cpu').items()})
        self.garment.eval()
        self.temps = json.loads((ROOT / 'Ashish' / 'local-pc' / 'fair_report.json').read_text())['temperatures']
        self.heads = AttributePredictor(model_name=fashion_tagger.MODEL_NAME).heads
        clip, processor = fashion_tagger._load_model()
        with torch.no_grad():
            t = clip.get_text_features(**processor(text=[basic_prompt(c, 'category') for c in CATEGORY_LABELS], return_tensors='pt', padding=True))
        self.category_text = (t / t.norm(dim=-1, keepdim=True)).numpy()
        self.text = {}
        for task in ('category', 'item', 'color'):
            names = [basic_prompt(l, 'color' if task == 'color' else 'category') for l in labels[task]]
            with torch.no_grad():
                v = clip.get_text_features(**processor(text=names, return_tensors='pt', padding=True))
            self.text[task] = (v / v.norm(dim=-1, keepdim=True)).numpy()
        self.scale = float(clip.logit_scale.exp())

    def pixels(self, image):
        image = ImageOps.pad(image, (max(image.size),) * 2, color=(245, 245, 245))
        x = torch.from_numpy(np.asarray(image.resize((224, 224), Image.Resampling.BICUBIC)).copy()).permute(2, 0, 1)[None].float() / 255
        return (x - MEAN) / STD

    @torch.inference_mode()
    def garment_probs(self, x):
        a, b = self.garment(x), self.garment(x.flip(-1))
        return {t: softmax(((a[t] + b[t]) / 2)[0].numpy() / self.temps[t]) for t in a}

    def merge(self, g, embedding):
        """Combine the two models' scores for one garment. Returns None when it is footwear or a suit."""
        steven = softmax(self.scale * (self.category_text @ embedding))
        if steven[CATEGORY_LABELS.index('Shoes')] >= SHOES or steven[CATEGORY_LABELS.index('Suits')] >= SUITS:
            return None
        L, out, score = self.garment.labels, {}, {}

        def pick(task, p):
            k = int(np.argmax(p))
            return L[task][k], float(p[k])
        def blend(task, s):
            p = np.exp((1 - SHARE) * np.log(g[task] + 1e-6) + SHARE * np.log(np.asarray(s) + 1e-6))
            return p / p.sum()
        seen = {t: softmax(self.scale * (v @ embedding)) for t, v in self.text.items()}
        out['category'], score['category'] = pick('category', blend('category', seen['category']))
        items = blend('item', seen['item']) * np.array([l in IN_CATEGORY[out['category']] for l in L['item']])
        out['item'], score['item'] = pick('item', items / max(items.sum(), 1e-9))
        out['color'], score['color'] = pick('color', blend('color', seen['color']))
        h = self.heads['design']
        s = dict(zip(h.classes_, h.predict_proba([embedding])[0]))
        s = np.array([s.get(l, 0) + (s.get('Plain', 0) if l == 'Solid' else 0) for l in L['pattern']])
        out['design'], score['design'] = pick('pattern', blend('pattern', s / max(s.sum(), 1e-9)))
        h = self.heads['material']
        m = dict(zip(h.classes_, h.predict_proba([embedding])[0]))
        s = np.array([sum(v for k, v in m.items() if FAMILY_OF.get(k) == f) for f in L['material']])
        family, score['material'] = pick('material', blend('material', s / max(s.sum(), 1e-9)))
        top = max(m, key=m.get)
        if top in KEEP_FABRIC and m[top] >= .5 and family != 'Denim':
            out['material'], score['material'] = top, float(m[top])
        else:
            out['material'] = max(FAMILY[family], key=lambda f: m.get(f, 0))
        out['family'] = family
        return out, score

    def tag(self, image):
        image = ImageOps.exif_transpose(image).convert('RGB')
        base = fashion_tagger._steven_tag_image(image)
        merged = self.merge(self.garment_probs(self.pixels(image)), image_embedding(image))
        if merged is None:
            return base
        out, score = merged
        source = dict.fromkeys(('category', 'item', 'color', 'design', 'material'), 'garment_model')
        fit, fit_score, fit_source = base.get('fit'), base['scores'].get('fit'), base['predictions']['fit']['source']
        if base['category'] != out['category']:                      # fit choices depend on the category
            labels = allowed_labels('fit', out['category'])
            fit, fit_score = fashion_tagger._best_match(image, labels, [f'a photo of {l.lower()} fit clothing' for l in labels])
            fit_source = 'zero_shot'
        values = {'item': out['item'], 'category': out['category'], 'color': out['color'], 'design': out['design'], 'material': out['material'], 'fit': fit}
        scores = {**{k: score[k] for k in source}, 'fit': fit_score}
        source['fit'] = fit_source
        return {**values, 'scores': scores, 'predictions': {k: {'value': values[k], 'score': scores[k], 'source': source[k]} for k in values},
                'context': {'category': out['category'], 'item': out['item']}}


def install():
    fashion_tagger._steven_tag_image = fashion_tagger.tag_image
    combined = Combined()
    fashion_tagger.tag_image = combined.tag
    return combined
