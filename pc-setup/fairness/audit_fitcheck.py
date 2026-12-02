"""Audit FitCheck's own recognition (Steven's model) on the same test garments, by women's/men's/children's clothing.

Run with Steven/.venv. Design and material are scored only on garments Steven's training never used.
"""
import json
import sys
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path[:0] = [str(HERE), str(ROOT / 'Steven' / 'local-pc')]
sys.dont_write_bytecode = True
import design_material as dm
import joblib
from fairdata import ATTRIBUTES
import fairdata
from fashion_labels import CATEGORY_LABELS, COLOR_LABELS, ITEM_TO_CATEGORY, allowed_labels, basic_prompt
from transformers import CLIPModel, CLIPProcessor

rows, labels = fairdata.load()
data = np.load(dm.CACHE)
assert [r['garment'] for r in rows] == data['meta'][:, 0].tolist()
x = torch.from_numpy(data['x'][:, 1].astype(np.float32)).cuda()


def used_by_steven(field):
    keep = []
    for stamp, side, pattern, kind, fabric in data['meta']:
        name = (None if dm.DESIGN.get(pattern) in ('Graphic', 'Embroidered') and side == 'back' else dm.DESIGN.get(pattern)) if field == 'design' else dm.material(fabric, kind)
        keep.append(name)
    import collections
    count = collections.Counter(k for k in keep if k)
    ok = np.array([bool(k) and count[k] >= 15 for k in keep])
    unique = np.array(sorted(set(data['meta'][ok, 0])))
    np.random.default_rng(42).shuffle(unique)
    return set(unique[:int(np.ceil(.85 * len(unique)))])


model = CLIPModel.from_pretrained(dm.MODEL).cuda().eval()
processor = CLIPProcessor.from_pretrained(dm.MODEL)


def text(prompts):
    with torch.no_grad():
        return F.normalize(model.get_text_features(**processor(text=prompts, return_tensors='pt', padding=True).to('cuda')), dim=-1)


test = np.array([i for i, r in enumerate(rows) if r['split'] == 'test'])
v = x[test]
items = list(ITEM_TO_CATEGORY)
S = {'category': (v @ text([basic_prompt(c, 'category') for c in CATEGORY_LABELS]).T).cpu().numpy(),
     'item': (v @ text([basic_prompt(c, 'category') for c in items]).T).cpu().numpy(),
     'color': (v @ text([basic_prompt(c, 'color') for c in COLOR_LABELS]).T).cpu().numpy()}
heads = {f: joblib.load(ROOT / 'Steven' / 'models' / 'design-material' / f'{f}_classifier.joblib')['classifier'] for f in ('design', 'material')}
pred = {'category': [CATEGORY_LABELS[k] for k in S['category'].argmax(1)], 'color': [COLOR_LABELS[k] for k in S['color'].argmax(1)]}
pred['item'] = []
for n, c in enumerate(pred['category']):
    allowed = allowed_labels('item', c)
    pred['item'].append(max((S['item'][n][k], l) for k, l in enumerate(items) if l in allowed)[1])
D = {f: h.classes_[h.decision_function(v.cpu().numpy()).argmax(1)] for f, h in heads.items()}
FAMILY = {'Cotton': 'Cotton', 'Jersey': 'Cotton', 'Denim': 'Denim', 'Polyester': 'Synthetic', 'Nylon': 'Synthetic', 'Synthetic': 'Synthetic', 'Spandex': 'Synthetic', 'Fleece': 'Synthetic', 'Wool': 'Wool', 'Cashmere': 'Wool', 'Silk': 'Silk', 'Other': 'Viscose'}
pred['pattern'] = ['Solid' if d == 'Plain' else d for d in D['design']]
pred['material'] = [FAMILY.get(d, d) for d in D['material']]
seen = {'pattern': used_by_steven('design'), 'material': used_by_steven('material')}
who = np.array([rows[i]['wearer'] for i in test])
out = {}
print('FITCHECK RECOGNITION (the model in the app now), same test garments')
for t in ('category', 'item', 'color', 'pattern', 'material'):
    keep = np.array([bool(rows[i][t] and rows[i][t] in labels[t] and rows[i]['garment'] not in seen.get(t, ())) for i in test])
    ok = np.array([pred[t][n] == rows[i][t] for n, i in enumerate(test)])
    by = {w: (float(ok[keep & (who == w)].mean()), int((keep & (who == w)).sum())) for w in ('Women', 'Men', 'Children')}
    accs = [a for a, _ in by.values()]
    out[t] = {'photos': int(keep.sum()), 'accuracy': float(ok[keep].mean()), 'by wearer': by, 'gap points': 100 * (max(accs) - min(accs))}
    print(f"  {t:9s} {ok[keep].mean():.1%} (n={keep.sum()})  " + '  '.join(f'{w} {a:.1%} (n={n})' for w, (a, n) in by.items()) + f'  gap {100 * (max(accs) - min(accs)):.1f}')
print('  overall', f"{np.mean([out[t]['accuracy'] for t in ATTRIBUTES]):.1%}")
(HERE / 'fitcheck_audit.json').write_text(json.dumps(out, indent=1))
