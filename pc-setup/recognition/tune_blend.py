"""Pick how much of Steven's model to blend in, using validation garments plus 19 hand-checked catalog photos."""
import json
import sys

import numpy as np
import torch
from PIL import Image, ImageOps

import combined as cb
import fairdata
from fashion_labels import COLOR_LABELS, ITEM_TO_CATEGORY, basic_prompt
from train_fair import MEAN, STD, Images, predict

ITEMS = list(ITEM_TO_CATEGORY)
# Checked by eye: (category, color, pattern); '' = ambiguous, not scored. None of these were used in any training.
CATALOG = [('Tops', 'Blue', 'Solid'), ('Tops', 'White', 'Graphic'), ('Tops', 'White', ''), ('Tops', 'Blue', ''), ('Tops', 'Black', 'Graphic'), ('Tops', 'White', 'Graphic'),
           ('Tops', 'Pink', 'Solid'), ('Tops', 'Red', 'Solid'), ('Tops', '', 'Patterned'), ('Tops', 'Blue', 'Patterned'), ('Tops', '', 'Striped'), ('Tops', 'Orange', 'Solid'),
           ('Tops', 'Blue', ''), ('Tops', 'Black', 'Solid'), ('Tops', 'Black', 'Solid'), ('Tops', 'Gray', 'Graphic')]


def crop(im, pad=.02):
    """Trim a plain background so the garment fills the frame, like the training photos."""
    a = np.asarray(im).astype(int)
    edge = np.concatenate([a[:4].reshape(-1, 3), a[-4:].reshape(-1, 3), a[:, :4].reshape(-1, 3), a[:, -4:].reshape(-1, 3)])
    bg = np.median(edge, 0)
    if (np.abs(edge - bg).max(1) < 24).mean() < .75:
        return im, False                                             # busy background: leave it alone
    mask = np.abs(a - bg).max(-1) > 24
    rows, cols = np.where(mask.mean(1) > .01)[0], np.where(mask.mean(0) > .01)[0]
    if len(rows) < 20 or len(cols) < 20:
        return im, False
    h, w = a.shape[:2]
    t, b, l, r = max(0, rows[0] - int(pad * h)), min(h, rows[-1] + int(pad * h)), max(0, cols[0] - int(pad * w)), min(w, cols[-1] + int(pad * w))
    return im.crop((l, t, r, b)), True


def tensor(im, mode):
    if mode == 'pad':
        im = ImageOps.pad(im, (max(im.size),) * 2, color=(245, 245, 245))
    elif mode in ('crop', 'crop-squash'):
        im, ok = crop(im)
        if mode == 'crop' or not ok:
            im = ImageOps.pad(im, (max(im.size),) * 2, color=(245, 245, 245))
    x = torch.from_numpy(np.asarray(im.resize((224, 224), Image.Resampling.BICUBIC)).copy()).permute(2, 0, 1)[None].float() / 255
    return (x - MEAN) / STD


def main():
    c = cb.Combined()
    clip, processor = cb.fashion_tagger._load_model()

    def text(prompts):
        with torch.no_grad():
            t = clip.get_text_features(**processor(text=prompts, return_tensors='pt', padding=True))
        return (t / t.norm(dim=-1, keepdim=True)).numpy()
    L = c.garment.labels
    T = {'category': text([basic_prompt(l, 'category') for l in L['category']]), 'item': text([basic_prompt(l, 'category') for l in L['item']]), 'color': text([basic_prompt(l, 'color') for l in L['color']])}
    FAM = {l: fam for fam, ls in cb.FAMILY.items() for l in ls} | {'Jersey': 'Cotton', 'Cashmere': 'Wool', 'Spandex': 'Synthetic', 'Fleece': 'Synthetic'}

    def steven(e):
        out = {t: cb.softmax(c.scale * (T[t] @ e)) for t in T}
        h = c.heads['design']; s = dict(zip(h.classes_, h.predict_proba([e])[0]))
        p = np.array([s.get(l, 0) + (s.get('Plain', 0) if l == 'Solid' else 0) for l in L['pattern']]); out['pattern'] = p / max(p.sum(), 1e-9)
        h = c.heads['material']; m = dict(zip(h.classes_, h.predict_proba([e])[0]))
        p = np.array([sum(v for k, v in m.items() if FAM.get(k) == f) for f in L['material']]); out['material'] = p / max(p.sum(), 1e-9)
        return out
    blend = lambda g, s, w: np.log(g + 1e-6) * (1 - w) + np.log(s + 1e-6) * w
    temper = lambda p, t: cb.softmax(np.log(np.clip(p, 1e-8, 1)) / c.temps[t])

    rows, labels = fairdata.load()
    val = np.array([i for i, r in enumerate(rows) if r['split'] == 'validation'])
    c.garment.cuda()
    pv = predict(c.garment, Images(), val)
    c.garment.cpu()
    X = np.load(cb.HERE.parent / 'data' / 'embeddings.npz')['x'][:, 1].astype(np.float32)
    S = [steven(X[i]) for i in val]
    G = [{t: temper(pv[t][n], t) for t in fairdata.TASKS} for n in range(len(val))]
    base = cb.ROOT / 'Anna' / 'IDM-VTON' / 'gradio_demo' / 'example' / 'cloth'
    photos = [ImageOps.exif_transpose(Image.open(f)).convert('RGB') for f in sorted(base.iterdir())]
    extra = cb.ROOT / 'fitcheck/src/features/collections/public/item-photos'
    for n in ('Brown_hoodie.jpg', 'Teeshift.png', 'mlz-ctg-laydown-1-1738170772_thumb.jpg'):
        photos.append(ImageOps.exif_transpose(Image.open(extra / n)).convert('RGB'))
    truth = CATALOG + [('Outerwear', 'Brown', 'Solid'), ('Tops', 'Black', 'Solid'), ('Tops', '', 'Solid')]
    emb = [cb.image_embedding(p) for p in photos]
    SC = [steven(e) for e in emb]
    print('weight of Steven | validation garments: category item color pattern material')
    for w in (0, .15, .3, .45, .6):
        r = []
        for t in ('category', 'item', 'color', 'pattern', 'material'):
            ok = [n for n, i in enumerate(val) if rows[i][t] in L[t]]
            r.append(np.mean([L[t][int(blend(G[n][t], S[n][t], w).argmax())] == rows[val[n]][t] for n in ok]))
        print(f'  {w:.2f} | ' + ' '.join(f'{v:.3f}' for v in r))
    for mode in ('pad', 'crop', 'crop-squash', 'squash'):
        GC = []
        for p in photos:
            with torch.inference_mode():
                x = tensor(p, mode)
                a, b = c.garment(x), c.garment(x.flip(-1))
            GC.append({t: cb.softmax(((a[t] + b[t]) / 2)[0].numpy() / c.temps[t]) for t in a})
        for w in (0, .15, .3, .45, .6, 1):
            r = []
            for k, t in enumerate(('category', 'color', 'pattern')):
                ok = [n for n in range(len(photos)) if truth[n][k]]
                hit = [L[t][int(blend(GC[n][t], SC[n][t], w).argmax())] == truth[n][k] for n in ok]
                r.append(f'{sum(hit)}/{len(hit)}')
            print(f'  catalog {mode:12s} w={w:.2f}  category {r[0]}  color {r[1]}  pattern {r[2]}')


if __name__ == '__main__':
    main()
