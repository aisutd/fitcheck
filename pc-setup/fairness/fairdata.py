"""Labels and images for FitCheck's fairness model, from the second-hand garment dataset (CC BY 4.0)."""
import ast
import collections
import glob
import io
import json
import re
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DATA = ROOT / 'Steven' / 'data' / 'secondhand' / 'data'
CACHE = HERE.parent / 'data'
ATTRIBUTES = ('category', 'color', 'material', 'pattern')
EXTRA = ('item',)                                   # finer than category; reported, not part of the overall score
TASKS = ATTRIBUTES + EXTRA
SPLITS = ('train', 'validation', 'test')

CATEGORY = {**dict.fromkeys(['Top', 'T-shirt', 'Blouse', 'Shirt', 'Tank top', 'Sweater', 'Cardigan', 'Training top'], 'Tops'),
            **dict.fromkeys(['Trousers', 'Jeans', 'Shorts', 'Skirt', 'Tights', 'Winter trousers', 'Rain trousers'], 'Bottoms'),
            'Dress': 'Dresses',
            **dict.fromkeys(['Jacket', 'Outerwear', 'Blazer', 'Winter jacket', 'Rain jacket', 'Denim jacket', 'Hoodie'], 'Outerwear')}
ITEM = {'T-shirt': 't-shirt', 'Shirt': 'shirt', 'Blouse': 'blouse', 'Sweater': 'sweater', 'Cardigan': 'sweater', 'Hoodie': 'hoodie',
        'Jacket': 'jacket', 'Denim jacket': 'jacket', 'Blazer': 'jacket', 'Winter jacket': 'coat', 'Rain jacket': 'jacket',
        'Trousers': 'pants', 'Winter trousers': 'pants', 'Rain trousers': 'pants', 'Jeans': 'jeans', 'Shorts': 'shorts', 'Skirt': 'skirt', 'Dress': 'dress'}
COLOR = {c: c for c in ('Black', 'Blue', 'White', 'Pink', 'Beige', 'Green', 'Red', 'Brown', 'Purple', 'Yellow', 'Orange')} | {'Grey': 'Gray'}
PATTERN = {'': 'Solid', 'none': 'Solid', 'Plain': 'Solid', 'Floral print': 'Floral', 'Striped': 'Striped', 'Checkered print': 'Plaid',
           'Dots': 'Polka Dot', 'Logo print': 'Graphic', 'Lace': 'Lace', 'Embroidered': 'Embroidered', 'Geometric print': 'Patterned', 'Animal print': 'Patterned'}
FIBRES = [('Cotton', r'cott|bomull|^cot$|algod'), ('Synthetic', r'^pol[iy]?(y|e)?s|^poly$|polyest|polest|polys|nylo|polyamid|acry|akry'),
          ('Stretch', r'elast|elas$|lycra|spandex|elstane|elestane'), ('Wool', r'wool|^ull$|mohair|merino'), ('Silk', r'^silk'),
          ('Viscose', r'visc|visk|viso|rayon|modal|lyocell')]


def material(text, kind):
    """Fabric family when one fibre clearly dominates (80%+). Mixed or unreadable labels are left out."""
    text = (text or '').lower().replace(',', ' ')
    if re.search(r'outer|inner|lining|shell|interior|exterior|unknown|\?|match|signal', text):
        return None
    parts = collections.Counter()
    for share, word in re.findall(r'(\d{1,3})\s*%\s*([a-zåäö]+)', text):
        name = next((n for n, p in FIBRES if re.search(p, word)), None)
        if name is None:
            return None
        parts[name] += int(share)
    if not parts or not 95 <= sum(parts.values()) <= 105:
        return None
    if len(parts) > 1:
        parts.pop('Stretch', 0)
    name, share = parts.most_common(1)[0]
    if share < 80 or name == 'Stretch':
        return None
    return 'Denim' if kind in ('Jeans', 'Denim jacket') and name == 'Cotton' else name


def build_cache():
    import pyarrow.parquet as pq
    from PIL import Image
    from scipy import ndimage
    CACHE.mkdir(exist_ok=True)
    files = sorted(glob.glob(str(DATA / '*.parquet')))
    info = json.loads(pq.read_schema(files[0]).metadata[b'huggingface'])['info']['features']
    P, T, C = (info[k]['names'] for k in ('pattern', 'type', 'category'))
    total = sum(pq.ParquetFile(f).metadata.num_rows for f in files)
    images = np.lib.format.open_memmap(CACHE / 'images.npy', 'w+', np.uint8, (total, 224, 224, 3))
    masks = np.lib.format.open_memmap(CACHE / 'background.npy', 'w+', np.uint8, (total, 224 * 28))
    rows = []
    for path in files:
        for batch in pq.ParquetFile(path).iter_batches(batch_size=64, columns=['filename', 'image_type', 'pattern', 'type', 'category', 'material', 'colors', 'image']):
            for r in batch.to_pylist():
                if not r['image'] or None in (r['pattern'], r['type'], r['category']):
                    continue
                im = np.asarray(Image.open(io.BytesIO(r['image']['bytes'])).convert('RGB').resize((224, 224)))
                dark, _ = ndimage.label(im.max(-1) <= 6)                    # black area touching the border is background
                edge = np.unique(np.concatenate([dark[0], dark[-1], dark[:, 0], dark[:, -1]]))
                background = np.isin(dark, edge[edge > 0])
                i = len(rows)
                images[i], masks[i] = im, np.packbits(background.ravel())
                kind = T[r['type']].strip()
                try:
                    colors = ast.literal_eval(r['colors'] or '[]')
                except (ValueError, SyntaxError):
                    colors = []
                wearer = {'Ladies': 'Women', 'Men': 'Men', 'Children': 'Children', 'Unisex': 'Unisex', 'ladys': 'Women', 'men': 'Men', 'children': 'Children', 'unisex': 'Unisex'}[C[r['category']]]
                side = r['image_type']
                pattern = PATTERN.get(P[r['pattern']])
                if pattern in ('Graphic', 'Embroidered') and side == 'back':
                    pattern = None
                rows.append({'garment': r['filename'].split('_', 1)[1], 'side': side, 'wearer': wearer, 'category': CATEGORY.get(kind), 'item': ITEM.get(kind),
                             'color': COLOR.get(colors[0]) if len(colors) == 1 else None, 'material': material(r['material'], kind), 'pattern': pattern})
        print(Path(path).name, len(rows), flush=True)
    garments = sorted({r['garment'] for r in rows})
    np.random.default_rng(2026).shuffle(garments)
    n = len(garments)
    part = {g: 'train' if i < .7 * n else 'validation' if i < .85 * n else 'test' for i, g in enumerate(garments)}
    for r in rows:
        r['split'] = part[r['garment']]
    (CACHE / 'rows.json').write_text(json.dumps(rows))
    print(len(rows), 'photos', n, 'garments', collections.Counter(r['split'] for r in rows))


def load():
    rows = json.loads((CACHE / 'rows.json').read_text())
    train = [r for r in rows if r['split'] == 'train']
    labels = {}
    for t in TASKS:
        counts = collections.Counter(r[t] for r in train if r[t])
        labels[t] = sorted(k for k, v in counts.items() if v >= 100)
    return rows, labels


if __name__ == '__main__':
    build_cache()
    rows, labels = load()
    for t in TASKS:
        print(t, collections.Counter(r[t] for r in rows if r['split'] == 'test' and r[t]).most_common())
    print('wearer', collections.Counter(r['wearer'] for r in rows if r['split'] == 'test'))
