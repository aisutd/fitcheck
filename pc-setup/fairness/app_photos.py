"""Check the fairness model on app-style photos (Steven's labeled clothing, sample garments, people)."""
import json
import sys
from pathlib import Path

import torch
from PIL import Image, ImageDraw, ImageOps

import fairdata
from evaluate_fair import load_model
from train_fair import MEAN, STD

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
import numpy as np


def prepare(im):
    im = ImageOps.exif_transpose(im).convert('RGB')
    im = ImageOps.pad(im, (max(im.size),) * 2, color=im.resize((1, 1)).getpixel((0, 0)) if False else (245, 245, 245))
    x = torch.from_numpy(np.asarray(im.resize((224, 224), Image.Resampling.BICUBIC)).copy()).permute(2, 0, 1)[None].float() / 255
    return ((x - MEAN) / STD).cuda()


def main():
    model = load_model()
    svc = ROOT / 'fitcheck' / 'services' / 'recognition' / 'training-app'
    files = []
    for line in (svc / 'labels.jsonl').read_text(encoding='utf-8').splitlines():
        if line.strip():
            r = json.loads(line)
            if r['category'] != 'Shoes':
                if r['item'] == 'jacket':
                    r['category'] = 'Outerwear'
                files.append((svc / 'photos' / r['filename'], r))
    labeled = len(files)
    ex = ROOT / 'Anna' / 'IDM-VTON' / 'gradio_demo' / 'example'
    files += [(f, {}) for f in sorted((ex / 'cloth').iterdir())] + [(f, {}) for f in sorted((ex / 'human').iterdir())]
    W, H, cols = 165, 200, 10
    sheet = Image.new('RGB', (cols * W, ((len(files) + cols - 1) // cols) * H), 'white')
    d = ImageDraw.Draw(sheet)
    hits = {'category': [0, 0], 'item': [0, 0], 'color': [0, 0]}
    for i, (f, r) in enumerate(files):
        im = Image.open(f)
        with torch.no_grad():
            out = model(prepare(im))
        p = {t: model.labels[t][int(v.argmax())] for t, v in out.items()}
        for t in hits:
            if r.get(t) in model.labels[t]:
                hits[t][1] += 1
                hits[t][0] += p[t] == r[t]
        im = ImageOps.exif_transpose(im).convert('RGB')
        im.thumbnail((W - 8, H - 60))
        x, y = (i % cols) * W, (i // cols) * H
        sheet.paste(im, (x + 3, y + 2))
        d.text((x + 3, y + H - 56), f"{p['category']} / {p['item']}", fill='black')
        d.text((x + 3, y + H - 42), f"{p['color']} / {p['pattern']}", fill='black')
        d.text((x + 3, y + H - 28), p['material'], fill='black')
        if r:
            d.text((x + 3, y + H - 14), f"[{r['category']} {r['item']} {r['color']}]", fill='gray')
    sheet.save(HERE / 'app-style-photos.png')
    print(labeled, {t: f'{a}/{b}' for t, (a, b) in hits.items()})


if __name__ == '__main__':
    main()
