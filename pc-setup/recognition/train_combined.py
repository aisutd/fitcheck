"""Train one FashionCLIP for category + item + color together, on the GPU.

Same method and settings as Steven's train_colors.py / train_categories.py (image encoder only,
AdamW, learning rate 1e-6, 3 epochs, batch 4, seed 42). One model is needed because the app's
server loads one. Default: test only. --save trains on every labeled photo and saves the model.
"""
import argparse
import json
import random
import time
from pathlib import Path

import compare                      # sets up the path to the recognition code
import torch
from PIL import Image, ImageOps
from sklearn.model_selection import StratifiedKFold
from transformers import CLIPModel, CLIPProcessor
from attribute_data import read_labels
from fashion_labels import (CATEGORY_LABELS, COLOR_LABELS, DESIGN_LABELS, ITEM_TO_CATEGORY, MATERIAL_LABELS,
                            allowed_labels, basic_prompt)

ITEMS = list(ITEM_TO_CATEGORY)
FIELDS = {'category': (CATEGORY_LABELS, 'category'), 'item': (ITEMS, 'category'), 'color': (COLOR_LABELS, 'color')}
WATCH = {'design': (DESIGN_LABELS, 'design'), 'material': (MATERIAL_LABELS, 'material')}
BATCH, RATE, SEED = 4, 1e-6, 42
DEVICE = 'cuda'


def prompts(processor, labels, template):
    return dict(processor(text=[basic_prompt(x, template) for x in labels], return_tensors='pt', padding=True).to(DEVICE))


def load_pixels(processor, rows):
    out = []
    for row in rows:
        with Image.open(row['path']) as image:
            out.append(processor(images=ImageOps.exif_transpose(image).convert('RGB'), return_tensors='pt')['pixel_values'][0])
    return torch.stack(out).to(DEVICE)


def fit(rows, pixels, processor, epochs, rate=RATE):
    random.seed(SEED)
    torch.manual_seed(SEED)
    model = CLIPModel.from_pretrained(compare.BASE).to(DEVICE)
    for name, p in model.named_parameters():
        p.requires_grad_(name.startswith(('vision_model.', 'visual_projection.')))
    parameters = [p for p in model.parameters() if p.requires_grad]
    optimizer = torch.optim.AdamW(parameters, lr=rate, weight_decay=0.01)
    text = {f: prompts(processor, labels, t) for f, (labels, t) in FIELDS.items()}
    model.train()
    model.text_model.eval()
    order = list(range(len(rows)))
    for _ in range(epochs):
        random.shuffle(order)
        for start in range(0, len(order), BATCH):
            batch = order[start:start + BATCH]
            loss = 0
            for field, (labels, _) in FIELDS.items():
                use = [i for i in batch if field in rows[i]['labels']]
                if use:
                    target = torch.tensor([labels.index(rows[i]['labels'][field]) for i in use], device=DEVICE)
                    loss = loss + torch.nn.functional.cross_entropy(model(pixel_values=pixels[use], **text[field]).logits_per_image, target)
            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(parameters, 1.0)
            optimizer.step()
    return model.eval()


@torch.no_grad()
def predict(model, processor, pixels, fields):
    out = {}
    for field, (labels, template) in fields.items():
        out[field] = model(pixel_values=pixels, **prompts(processor, labels, template)).logits_per_image.cpu()
    picks = []
    for n in range(len(pixels)):
        row = {}
        for field, (labels, _) in fields.items():
            allowed = allowed_labels('item', row['category']) if field == 'item' else labels
            row[field] = max((float(s), l) for s, l in zip(out[field][n], labels) if l in allowed)[1]
        picks.append(row)
    return picks


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--save', type=Path)
    parser.add_argument('--epochs', type=int, default=3)
    args = parser.parse_args()
    compare.make_labels()
    rows = read_labels(compare.FIXED)
    processor = CLIPProcessor.from_pretrained(compare.BASE)
    pixels = load_pixels(processor, rows)
    if args.save:
        if args.save.exists():
            parser.error('output already exists')
        model = fit(rows, pixels, processor, args.epochs)
        model.save_pretrained(args.save)
        processor.save_pretrained(args.save)
        print('saved', args.save)
        return
    base = CLIPModel.from_pretrained(compare.BASE).to(DEVICE).eval()
    everything = {**FIELDS, **WATCH}
    standard = predict(base, processor, pixels, everything)
    del base
    report = {}
    for epochs in (3, 6):
        for split in (42, 7, 123):
            began, seen = time.time(), [None] * len(rows)
            for a, b in StratifiedKFold(5, shuffle=True, random_state=split).split(rows, [r['labels']['category'] for r in rows]):
                model = fit([rows[i] for i in a], pixels[a.tolist()], processor, epochs)
                for i, p in zip(b, predict(model, processor, pixels[b.tolist()], everything)):
                    seen[i] = p
                del model
                torch.cuda.empty_cache()
            line = {}
            for field in FIELDS:
                use = [i for i, r in enumerate(rows) if field in r['labels']]
                hit = lambda p: sum(p[i][field] == rows[i]['labels'][field] for i in use)
                line[field] = [len(use), hit(standard), hit(seen)]
            same = {f: sum(a[f] == b[f] for a, b in zip(standard, seen)) for f in WATCH}
            report[f'{epochs} epochs, split {split}'] = {'n/standard/trained': line, 'unchanged': same}
            print(f"epochs {epochs} split {split}: " + '  '.join(f"{f} {v[1]}->{v[2]}/{v[0]}" for f, v in line.items()) +
                  f"  | same answer as before: design {same['design']}/{len(rows)} material {same['material']}/{len(rows)}  ({time.time() - began:.0f}s)", flush=True)
    (compare.HERE / 'combined_report.json').write_text(json.dumps(report, indent=2) + '\n')


if __name__ == '__main__':
    main()
