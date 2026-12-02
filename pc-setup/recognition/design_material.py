"""Train design and material on top of the recognition model, on the GPU.

Data: Wargon Innovation second-hand garments (CC BY 4.0). The image model is frozen, so category,
item and color answers cannot change. Each label starts as FashionCLIP's own wording; labels the
dataset covers are trained, the others stay exactly as they were.
"""
import argparse
import collections
import glob
import io
import json
import os
import re
import sys
from pathlib import Path

import compare
import numpy as np
import pyarrow.parquet as pq
import torch
import torch.nn.functional as F
from PIL import Image, ImageDraw
from transformers import CLIPModel, CLIPProcessor
from fashion_labels import DESIGN_LABELS, MATERIAL_LABELS, basic_prompt

HERE = compare.HERE
MODEL = HERE.parent / 'models' / 'fitcheck-fashionclip'
DATA = HERE.parent / 'data' / 'secondhand' / 'data'
CACHE = HERE.parent / 'data' / 'embeddings.npz'
LABELS = {'design': DESIGN_LABELS, 'material': MATERIAL_LABELS}
DESIGN = {'': 'Solid', 'none': 'Solid', 'Plain': 'Solid', 'Floral print': 'Floral', 'Striped': 'Striped', 'Checkered print': 'Plaid',
          'Dots': 'Polka Dot', 'Logo print': 'Graphic', 'Lace': 'Lace', 'Embroidered': 'Embroidered',
          'Geometric print': 'Patterned', 'Animal print': 'Patterned'}          # Other/Glitter/Transparent/Metallic: skipped
FIBRES = [('Cotton', r'cott|bomull|^cot$|algod'), ('Polyester', r'^pol[iy]?(y|e)?s|^poly$|polyest|polest|polys'), ('Nylon', r'nylo|polyamid'),
          ('Wool', r'wool|^ull$|mohair|merino'), ('Silk', r'^silk'), ('Linen', r'^linen$|^lin$|^linne$'), ('Leather', r'^leather$'),
          ('Spandex', r'elast|elas$|lycra|spandex|elstane|elestane'), ('Synthetic', r'acry|akry'), ('Other', r'visc|visk|viso|rayon|modal|lyocell|acetate')]
TYPES = {'Jeans', 'Denim jacket'}


def fibre(word):
    for name, pattern in FIBRES:
        if re.search(pattern, word):
            return name
    return None


def material(text, kind):
    """Main fabric from a composition such as '95% cotton 5% elastane'. None when unclear."""
    text = (text or '').lower().replace(',', ' ')
    if re.search(r'outer|inner|lining|shell|interior|exterior|unknown|\?|match|signal', text):
        return None
    parts = collections.Counter()
    for share, word in re.findall(r'(\d{1,3})\s*%\s*([a-zåäö]+)', text):
        name = fibre(word)
        if name is None:
            return None
        parts[name] += int(share)
    if not parts or not 95 <= sum(parts.values()) <= 105:
        return None
    parts.pop('Spandex', 0) if len(parts) > 1 else None          # a little stretch does not change the main fabric
    name, share = parts.most_common(1)[0]
    if share < 70:
        return 'Blend'
    return 'Denim' if kind in TYPES and name == 'Cotton' else name


def embed():
    device = 'cuda'
    model = CLIPModel.from_pretrained(MODEL).to(device).eval().half()
    processor = CLIPProcessor.from_pretrained(MODEL)
    mean = torch.tensor(processor.image_processor.image_mean, device=device).view(1, 3, 1, 1)
    std = torch.tensor(processor.image_processor.image_std, device=device).view(1, 3, 1, 1)
    files = sorted(glob.glob(str(DATA / '*.parquet')))
    names = json.loads(pq.read_schema(files[0]).metadata[b'huggingface'])['info']['features']
    P, T = names['pattern']['names'], names['type']['names']
    out, meta = [], []

    def run(images):
        x = torch.from_numpy(np.stack(images)).to(device).permute(0, 3, 1, 2).float() / 255
        with torch.no_grad():
            v = model.get_image_features(pixel_values=((x - mean) / std).half()).float()
        return F.normalize(v, dim=-1).cpu().numpy().astype(np.float16)

    rng = np.random.default_rng(0)
    for path in files:
        for batch in pq.ParquetFile(path).iter_batches(batch_size=128, columns=['filename', 'image_type', 'pattern', 'type', 'material', 'image']):
            raw, light = [], []
            for r in batch.to_pylist():
                if not r['image'] or r['pattern'] is None or r['type'] is None:
                    continue
                im = Image.open(io.BytesIO(r['image']['bytes'])).convert('RGB').resize((224, 224))
                raw.append(np.asarray(im))
                # The background is black; fill it from the corners with a light colour like the app's photos.
                shade = int(rng.integers(225, 256))
                filled = im.copy()
                for corner in ((0, 0), (223, 0), (0, 223), (223, 223), (111, 223)):
                    if max(filled.getpixel(corner)) <= 3:
                        ImageDraw.floodfill(filled, corner, (shade, shade, shade), thresh=6)
                light.append(np.asarray(filled))
                meta.append((r['filename'].split('_', 1)[1], r['image_type'], P[r['pattern']], T[r['type']].strip(), r['material'] or ''))
            if raw:
                out.append(np.stack([run(raw), run(light)], 1))
        print(path[-30:], len(meta), flush=True)
    np.savez(CACHE, x=np.concatenate(out), meta=np.array(meta))


def text_vectors(field):
    model = CLIPModel.from_pretrained(MODEL).to('cuda').eval()
    processor = CLIPProcessor.from_pretrained(MODEL)
    with torch.no_grad():
        t = model.get_text_features(**processor(text=[basic_prompt(x, field) for x in LABELS[field]], return_tensors='pt', padding=True).to('cuda'))
    return F.normalize(t, dim=-1), float(model.logit_scale.exp())


def scores(pred, y, count):
    recalls = [float((pred[y == c] == c).float().mean()) for c in range(count) if (y == c).any()]
    return float((pred == y).float().mean()), float(np.mean(recalls))


def prepare(field):
    data = np.load(CACHE)
    x, meta = data['x'], data['meta']
    labels, keep = [], []
    for i, (stamp, side, pattern, kind, fabric) in enumerate(meta):
        if field == 'design':
            name = DESIGN.get(pattern)
            if name in ('Graphic', 'Embroidered') and side == 'back':       # print is usually not visible from behind
                name = None
        else:
            name = material(fabric, kind)
        if name:
            keep.append(i)
            labels.append(LABELS[field].index(name))
    keep, y = np.array(keep), np.array(labels)
    counts = collections.Counter(y.tolist())
    ok = np.array([counts[v] >= 15 for v in y])
    keep, y = keep[ok], y[ok]
    stamps = meta[keep, 0]                                                  # split by garment: front and back stay together
    unique = np.array(sorted(set(stamps)))
    np.random.default_rng(42).shuffle(unique)
    n = len(unique)
    group = {s: 0 if i < .7 * n else 1 if i < .85 * n else 2 for i, s in enumerate(unique)}
    part = np.array([group[s] for s in stamps])
    tensor = lambda a: torch.from_numpy(a.astype(np.float32)).cuda()
    sets = [(tensor(x[keep[part == k]]), torch.from_numpy(y[part == k]).cuda()) for k in range(3)]
    return sets, stamps, part


def fit(train, start, scale, pull, power, extra=None, share=0.3, epochs=40, seed=42):
    torch.manual_seed(seed)
    (x, y), count = train, len(start)
    seen = torch.zeros(count, dtype=torch.bool, device='cuda')
    seen[y.unique()] = True
    freq = torch.bincount(y, minlength=count).float()
    weight = torch.where(seen, (freq.sum() / freq.clamp(min=1)) ** power, torch.zeros_like(freq))
    weight = weight / weight[seen].mean()
    w = start.clone().requires_grad_(True)
    opt = torch.optim.AdamW([w], lr=2e-3, weight_decay=0)
    for epoch in range(epochs):
        for idx in torch.randperm(len(y), device='cuda').split(1024):
            view = x[idx, torch.randint(0, 2, (len(idx),), device='cuda')]
            full = torch.where(seen[:, None], w, start)                    # unseen labels keep their original vector
            loss = F.cross_entropy(scale * view @ full.T, y[idx], weight=weight, label_smoothing=.05)
            if extra is not None:                                           # keep old answers where the dataset has no photos
                ex, ey = extra
                loss = loss + share * F.cross_entropy(scale * (ex @ full.T), ey)
            loss = loss + pull * ((w - start)[seen] ** 2).sum(-1).mean()
            opt.zero_grad()
            loss.backward()
            opt.step()
    return torch.where(seen[:, None], w, start).detach(), seen


KEEP = ['Leather', 'Suede', 'Velvet', 'Satin', 'Corduroy', 'Fleece', 'Rubber', 'Tweed']      # fabrics that are visible in a photo
BODY = {'jacket': ['Jacket', 'Outerwear', 'Blazer'], 'dress': ['Dress'], 'top': ['Top', 'T-shirt', 'Blouse'], 'pants': ['Trousers'],
        'skirt': ['Skirt'], 'coat': ['Outerwear', 'Winter jacket']}
FABRICS = {'jacket': ['Leather', 'Suede', 'Velvet', 'Corduroy', 'Fleece', 'Tweed'], 'dress': ['Velvet', 'Satin'], 'top': ['Velvet', 'Satin', 'Fleece'],
           'pants': ['Leather', 'Corduroy', 'Velvet'], 'skirt': ['Leather', 'Suede', 'Tweed'], 'coat': ['Leather', 'Suede', 'Tweed']}


def app_photos():
    """Embeddings of Steven's photos, from the same model, with the category label."""
    model = CLIPModel.from_pretrained(MODEL).to('cuda').eval()
    processor = CLIPProcessor.from_pretrained(MODEL)
    rows = compare.read_labels(compare.FIXED)
    out = []
    for r in rows:
        with Image.open(r['path']) as im:
            with torch.no_grad():
                out.append(model.get_image_features(**processor(images=im.convert('RGB'), return_tensors='pt').to('cuda'))[0])
    return F.normalize(torch.stack(out), dim=-1), rows


def replay(field, start, scale, photos, use_shoes):
    """Shoes keep the current model's answer; distinct fabrics get examples built from FashionCLIP's own wording."""
    x, rows = photos
    shoes = x[use_shoes]
    ex, ey = [shoes], [(shoes @ start.T).argmax(-1)]
    if field == 'material':
        model = CLIPModel.from_pretrained(MODEL).to('cuda').eval()
        processor = CLIPProcessor.from_pretrained(MODEL)

        def text(values):
            with torch.no_grad():
                return F.normalize(model.get_text_features(**processor(text=values, return_tensors='pt', padding=True).to('cuda')), dim=-1)
        data = np.load(CACHE)
        kinds = data['meta'][:, 3]
        g = torch.Generator('cuda').manual_seed(0)
        for item, types in BODY.items():
            pool = torch.from_numpy(data['x'][np.isin(kinds, types)][:, 1].astype(np.float32)).cuda()
            plain = text([f'a photo of a {item}'])
            for fabric in FABRICS[item]:
                shift = text([f'a photo of a {fabric.lower()} {item}']) - plain
                pick = pool[torch.randint(0, len(pool), (40,), generator=g, device='cuda')]
                ex.append(F.normalize(pick + 0.8 * shift, dim=-1))
                ey.append(torch.full((40,), LABELS[field].index(fabric), device='cuda'))
    return torch.cat(ex), torch.cat(ey)


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--embed', action='store_true')
    p.add_argument('--save', type=Path)
    a = p.parse_args()
    if a.embed:
        embed()
    report = {}
    for field in LABELS:
        (train, val, test), _, _ = prepare(field)
        names = LABELS[field]
        start, scale = text_vectors(field)
        n = len(names)
        print(f'\n{field.upper()}: train {len(train[1])} val {len(val[1])} test {len(test[1])} photos')
        print('  classes: ' + ', '.join(f'{names[c]} {k}' for c, k in collections.Counter(test[1].tolist()).most_common()))
        light = lambda s: s[0][:, 1]
        photos = app_photos()
        shoe = torch.tensor([r['labels'].get('category') == 'Shoes' for r in photos[1]], device='cuda').nonzero()[:, 0]
        # Honest shoe check: keep answers from half the shoes, test on the other half.
        half = [replay(field, start, scale, photos, shoe[k::2]) for k in (0, 1)]
        extra = replay(field, start, scale, photos, shoe)
        best = None
        for pull in (0, .05, .5):
            for power in (0, .5, 1):
                w, seen = fit(train, start, scale, pull, power, extra)
                acc, bal = scores((light(val) @ w.T).argmax(-1), val[1], n)
                key = acc + bal / 4                                         # mostly overall accuracy: fewer false 'Graphic'
                if best is None or key > best[0]:
                    best = (key, pull, power, w, seen)
        _, pull, power, w, seen = best
        kept = 0
        for k in (0, 1):
            trial, _ = fit(train, start, scale, pull, power, half[k])
            other = photos[0][shoe[1 - k::2]]
            kept += int(((other @ trial.T).argmax(-1) == (other @ start.T).argmax(-1)).sum())
        print(f'  chosen pull {pull} power {power}; shoes not used for training keep their answer: {kept}/{len(shoe)}')
        major = train[1].mode().values
        zero = (light(test) @ start.T).argmax(-1)
        masked = start @ torch.zeros(start.shape[1], 1, device='cuda')
        only = (light(test) @ start.T).masked_fill(~seen, -9).argmax(-1)
        new = (light(test) @ w.T).argmax(-1)
        rows = {'always the most common': torch.full_like(test[1], int(major)), 'current app': zero,
                'current app, dataset labels only': only, 'trained': new}
        report[field] = {'settings': {'pull': pull, 'power': power}, 'test_photos': len(test[1])}
        for k, pred in rows.items():
            acc, bal = scores(pred, test[1], n)
            report[field][k] = {'accuracy': acc, 'per_label_average': bal}
            print(f'  {k:34s} accuracy {acc:.1%}   average per label {bal:.1%}')
        for c in sorted(set(test[1].tolist()), key=lambda c: -int((test[1] == c).sum())):
            m = test[1] == c
            print(f'    {names[c]:12s} n={int(m.sum()):5d}  current {float((zero[m] == c).float().mean()):.0%} -> trained {float((new[m] == c).float().mean()):.0%}')
        if a.save:
            save(field, w * scale, a.save)
    (HERE / 'design_material_report.json').write_text(json.dumps(report, indent=2) + '\n')


def save(field, weights, folder):
    import joblib
    from sklearn.linear_model import LogisticRegression
    folder.mkdir(parents=True, exist_ok=True)
    names = np.array(LABELS[field])
    order = np.argsort(names)
    head = LogisticRegression()
    head.classes_ = names[order]
    head.coef_ = weights.cpu().numpy().astype(np.float64)[order]
    head.intercept_ = np.zeros(len(names))
    if field == 'design':                              # tiny chest logos count as 'logo print' in the dataset; be stricter
        head.intercept_[list(head.classes_).index('Graphic')] = -1.25
    head.n_features_in_ = head.coef_.shape[1]
    head.n_iter_ = np.array([1])
    joblib.dump({'field': field, 'embedding_model': MODEL.as_posix(), 'classifier': head}, folder / f'{field}_classifier.joblib')
    print('  saved', field)


if __name__ == '__main__':
    main()
