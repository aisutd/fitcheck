"""Does training on Steven's labels beat standard FashionCLIP on photos it has not seen?

Uses the code in fitcheck/services/recognition without changing it.
"""
import argparse
import json
import os
import random
import sys
import tempfile
import time
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
SERVICE = HERE.parents[1] / 'fitcheck' / 'services' / 'recognition'
sys.path.insert(0, str(SERVICE))
sys.dont_write_bytecode = True

import numpy as np
import torch
from PIL import Image, ImageOps
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedKFold
from transformers import CLIPModel, CLIPProcessor
from attribute_data import read_labels
from fashion_labels import CATEGORY_LABELS, COLOR_LABELS, ITEM_TO_CATEGORY, allowed_labels, basic_prompt

BASE = 'patrickjohncyh/fashion-clip'
FIXED = HERE / 'labels-fixed.jsonl'


def make_labels():
    source, out, changed = SERVICE / 'training-app' / 'labels.jsonl', [], []
    for line in source.read_text(encoding='utf-8').splitlines():
        if not line.strip():
            continue
        row = json.loads(line)
        expected = ITEM_TO_CATEGORY.get(row.get('item'))
        if expected and row.get('category') != expected:      # the app's own item -> category list
            changed.append(f"{row['filename']}: {row['category']} -> {expected}")
            row['category'] = expected
        row['image'] = Path(os.path.relpath(SERVICE / 'training-app' / 'photos' / row.pop('filename'), HERE)).as_posix()
        out.append(json.dumps(row))
    FIXED.write_text('\n'.join(out) + '\n', encoding='utf-8')
    return changed


def main():
    device = 'cuda'
    print('changed labels:', make_labels())
    rows = read_labels(FIXED)
    model = CLIPModel.from_pretrained(BASE).to(device).eval()
    processor = CLIPProcessor.from_pretrained(BASE)

    def text(prompts):
        with torch.no_grad():
            t = model.get_text_features(**processor(text=prompts, return_tensors='pt', padding=True).to(device))
        return (t / t.norm(dim=-1, keepdim=True)).cpu().numpy()

    vectors = []
    for row in rows:
        with Image.open(row['path']) as image:
            pixels = processor(images=ImageOps.exif_transpose(image).convert('RGB'), return_tensors='pt').to(device)
        with torch.no_grad():
            v = model.get_image_features(**pixels)
        vectors.append((v / v.norm(dim=-1, keepdim=True)).cpu().numpy()[0])
    X = np.stack(vectors)
    items = list(ITEM_TO_CATEGORY)
    T = {'category': text([basic_prompt(x, 'category') for x in CATEGORY_LABELS]),
         'item': text([basic_prompt(x, 'category') for x in items]),
         'color': text([basic_prompt(x, 'color') for x in COLOR_LABELS])}
    names = {'category': CATEGORY_LABELS, 'item': items, 'color': COLOR_LABELS}
    result = {'photos': len(rows)}

    def choose(field, scores, labels, category=None):
        allowed = allowed_labels(field, category) if field == 'item' and category else labels
        pick = [(s, l) for s, l in zip(scores, labels) if l in allowed]
        return max(pick)[1] if pick else None

    # Standard FashionCLIP, same order the app uses: category first, then item inside it.
    zero = {f: [] for f in T}
    for x in X:
        c = choose('category', T['category'] @ x, CATEGORY_LABELS)
        zero['category'].append(c)
        zero['item'].append(choose('item', T['item'] @ x, items, c))
        zero['color'].append(choose('color', T['color'] @ x, COLOR_LABELS))

    # Steven's classifiers, leave-one-out: every photo is predicted by a model that never saw it.
    trained = {f: [None] * len(rows) for f in T}
    for field in ('category', 'color', 'item'):
        use = [i for i, r in enumerate(rows) if field in r['labels']]
        for i in use:
            fit = [j for j in use if j != i]
            clf = LogisticRegression(max_iter=2000, random_state=42).fit(X[fit], [rows[j]['labels'][field] for j in fit])
            category = trained['category'][i] if field == 'item' else None
            trained[field][i] = choose(field, clf.predict_proba(X[i:i + 1])[0], list(clf.classes_), category)
    # Same, with less regularisation (the embeddings are unit length, so the default is very cautious).
    strong = {f: [None] * len(rows) for f in T}
    for field in ('category', 'color', 'item'):
        use = [i for i, r in enumerate(rows) if field in r['labels']]
        for i in use:
            fit = [j for j in use if j != i]
            clf = LogisticRegression(max_iter=5000, C=100, random_state=42).fit(X[fit], [rows[j]['labels'][field] for j in fit])
            category = strong['category'][i] if field == 'item' else None
            strong[field][i] = choose(field, clf.predict_proba(X[i:i + 1])[0], list(clf.classes_), category)
    print('\nCLASSIFIERS (leave-one-out, photo not seen in training)')
    for field in ('category', 'item', 'color'):
        use = [i for i, r in enumerate(rows) if field in r['labels']]
        hit = lambda p: sum(p[i] == rows[i]['labels'][field] for i in use)
        result[field] = {'n': len(use), 'standard': hit(zero[field]), 'stevens_classifier': hit(trained[field]), 'tuned_classifier': hit(strong[field])}
        print(f'  {field:9s} n={len(use)}  standard {hit(zero[field])}  Steven train.py {hit(trained[field])}  stronger {hit(strong[field])}', flush=True)
    for field in ('category', 'color', 'item'):
        print(f'  mistakes {field}: ' + '; '.join(f"{rows[i]['path'].name[:22]} {rows[i]['labels'][field]}: std={zero[field][i]} trained={strong[field][i]}"
              for i, r in enumerate(rows) if field in r['labels'] and (zero[field][i] != r['labels'][field] or strong[field][i] != r['labels'][field])))
    del model
    torch.cuda.empty_cache()

    # Steven's fine-tuning scripts, run on the GPU, 5 folds, scored at the final epoch.
    import train_categories
    import train_colors
    CLIPModel.save_pretrained = lambda *a, **k: None          # trial runs are not kept
    CLIPProcessor.save_pretrained = lambda *a, **k: None
    print('\nFINE-TUNING (5 folds, scored on held-out photos)')
    for field, module in (('color', train_colors), ('category', train_categories)):
        use = [{'path': r['path'], field: r['labels'][field], 'hash': r['hash']} for r in rows if field in r['labels']]
        y = [u[field] for u in use]
        for label, lr, epochs in (("Steven's settings", 1e-6, 3), ('longer', 1e-6, 12), ('stronger', 5e-6, 8)):
            base = after = total = 0
            began = time.time()
            for a, b in StratifiedKFold(5, shuffle=True, random_state=42).split(use, y):
                train, val = [use[i] for i in a], [use[i] for i in b]
                known = {r[field] for r in train}
                val = [r for r in val if r[field] in known]
                with tempfile.TemporaryDirectory() as folder:
                    out = Path(folder)
                    args = argparse.Namespace(seed=42, device='cuda', model=BASE, learning_rate=lr, epochs=epochs, batch_size=4,
                                              output=out, train=out, validation=out)
                    quiet, sys.stdout = sys.stdout, open(os.devnull, 'w')
                    try:
                        module.train_model(args, train, val)
                    finally:
                        sys.stdout.close()
                        sys.stdout = quiet
                    report = json.loads((out / 'training_report.json').read_text())
                base += round(report['baseline']['accuracy'] * len(val))
                after += round(report['epochs'][-1]['validation']['accuracy'] * len(val))
                total += len(val)
            result[f'finetune {field} {label}'] = {'n': total, 'standard': base, 'fine_tuned': after}
            print(f'  {field:9s} {label:18s} n={total}  standard {base}  fine-tuned {after}  ({time.time() - began:.0f}s)', flush=True)
    (HERE / 'comparison.json').write_text(json.dumps(result, indent=2) + '\n')


if __name__ == '__main__':
    main()
