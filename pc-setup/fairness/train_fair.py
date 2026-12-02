"""Train FitCheck's fairness model on the GPU: category, color, material, pattern (plus item).

Starts from FitCheck's own recognition model. Balances women's / men's / children's clothing.
Settings are chosen on the validation garments; the test garments are only used at the end.
"""
import argparse
import collections
import copy
import json
import math
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from torch import nn
from transformers import CLIPVisionModelWithProjection

import fairdata
from fairdata import ATTRIBUTES, TASKS

HERE = Path(__file__).resolve().parent
BASE = HERE.parents[1] / 'Steven' / 'models' / 'fitcheck-fashionclip'
OUT = HERE.parent / 'models' / 'fitcheck-fairness'
MEAN = torch.tensor([0.48145466, 0.4578275, 0.40821073]).view(1, 3, 1, 1)
STD = torch.tensor([0.26862954, 0.26130258, 0.27577711]).view(1, 3, 1, 1)


class FairModel(nn.Module):
    def __init__(self, labels, vision=None):
        super().__init__()
        self.vision = vision if vision is not None else CLIPVisionModelWithProjection.from_pretrained(BASE)
        self.labels = labels
        width = self.vision.config.hidden_size
        self.heads = nn.ModuleDict({t: nn.Sequential(nn.LayerNorm(width), nn.Dropout(.2), nn.Linear(width, len(labels[t]))) for t in TASKS})

    def forward(self, x):
        out = self.vision.vision_model(pixel_values=x)
        pooled = out.pooler_output + out.last_hidden_state[:, 1:].mean(1) * 0.5
        return {t: h(pooled) for t, h in self.heads.items()}


class Images:
    def __init__(self):
        self.x = np.load(fairdata.CACHE / 'images.npy', mmap_mode='r')
        self.m = np.load(fairdata.CACHE / 'background.npy', mmap_mode='r')

    def batch(self, idx, train, rng):
        order = np.argsort(idx)
        x = torch.from_numpy(np.ascontiguousarray(self.x[idx[order]]))[np.argsort(order)].cuda(non_blocking=True).permute(0, 3, 1, 2).float() / 255
        m = torch.from_numpy(np.unpackbits(self.m[idx[order]], axis=1)[:, :224 * 224].reshape(-1, 224, 224))[np.argsort(order)].cuda().bool()
        n = len(idx)
        if train:
            shade = torch.rand(n, 1, 1, 1, device='cuda') * .25 + .75
            shade = shade + torch.randn(n, 3, 1, 1, device='cuda') * .02
            black = torch.rand(n, device='cuda') < .15
            shade = torch.where(black[:, None, None, None], torch.zeros_like(shade), shade).clamp(0, 1)
        else:
            shade = torch.full((n, 3, 1, 1), .96, device='cuda')
        x = torch.where(m[:, None], shade.expand(n, 3, 1, 1), x)
        if train:
            flip = torch.rand(n, device='cuda') < .5
            x = torch.where(flip[:, None, None, None], x.flip(-1), x)
            s = torch.rand(n, device='cuda') * .25 + .85                       # zoom, shift, small turn
            a = (torch.rand(n, device='cuda') - .5) * .25
            t = (torch.rand(n, 2, device='cuda') - .5) * .12
            theta = torch.stack([torch.stack([s * a.cos(), -s * a.sin(), t[:, 0]], 1), torch.stack([s * a.sin(), s * a.cos(), t[:, 1]], 1)], 1)
            x = F.grid_sample(x, F.affine_grid(theta, x.shape, align_corners=False), padding_mode='border', align_corners=False)
            x = (x * (1 + (torch.rand(n, 1, 1, 1, device='cuda') - .5) * .16)).clamp(0, 1)   # light level only: colours must stay true
        return (x - MEAN.cuda()) / STD.cuda()


def targets(rows, labels):
    return {t: np.array([labels[t].index(r[t]) if r[t] in labels[t] else -1 for r in rows]) for t in TASKS}


@torch.no_grad()
def predict(model, images, idx, batch=256, flips=True):
    model.eval()
    out = {t: [] for t in TASKS}
    for part in np.array_split(idx, math.ceil(len(idx) / batch)):
        x = images.batch(part, False, None)
        with torch.autocast('cuda', dtype=torch.float16):
            logits = model(x)
            if flips:
                other = model(x.flip(-1))
                logits = {t: (logits[t] + other[t]) / 2 for t in TASKS}
        for t in TASKS:
            out[t].append(logits[t].float().softmax(-1).cpu())
    return {t: torch.cat(v).numpy() for t, v in out.items()}


def accuracy(probabilities, y, idx):
    res = {}
    for t in TASKS:
        truth = y[t][idx]
        ok = truth >= 0
        res[t] = float((probabilities[t].argmax(1)[ok] == truth[ok]).mean())
    res['overall'] = float(np.mean([res[t] for t in ATTRIBUTES]))
    return res


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--epochs', type=int, default=10)
    p.add_argument('--batch', type=int, default=96)
    p.add_argument('--lr', type=float, default=2e-5)
    p.add_argument('--balance', type=float, default=.5)
    p.add_argument('--out', type=Path, default=OUT)
    a = p.parse_args()
    torch.manual_seed(42)
    rng = np.random.default_rng(42)
    rows, labels = fairdata.load()
    y = targets(rows, labels)
    split = np.array([r['split'] for r in rows])
    train, val = np.where(split == 'train')[0], np.where(split == 'validation')[0]
    images = Images()
    model = FairModel(labels).cuda()
    print({t: labels[t] for t in TASKS}, flush=True)

    wearer = np.array([r['wearer'] for r in rows])
    counts = collections.Counter(wearer[train])
    group = np.array([(len(train) / counts[w]) ** a.balance for w in wearer[train]])
    rare = np.zeros(len(train))
    for t in ('color', 'material', 'pattern'):
        c = np.bincount(y[t][train][y[t][train] >= 0], minlength=len(labels[t]))
        w = np.sqrt(c.mean() / c)
        rare += np.where(y[t][train] >= 0, w[y[t][train]], 1)
    weight = group * (rare / 3) ** .5
    weight /= weight.sum()

    decay, plain = [], []
    layers = model.vision.config.num_hidden_layers
    groups = collections.defaultdict(list)
    for name, par in model.named_parameters():
        if name.startswith('heads'):
            groups['head'].append(par)
        elif 'visual_projection' in name:
            par.requires_grad_(False)
        elif '.layers.' in name:
            groups[int(name.split('.layers.')[1].split('.')[0])].append(par)
        else:
            groups['post' if 'post_layernorm' in name else 'stem'].append(par)
    rate = lambda k: a.lr * 25 if k == 'head' else a.lr if k == 'post' else a.lr * .8 ** layers if k == 'stem' else a.lr * .8 ** (layers - 1 - k)
    opt = torch.optim.AdamW([{'params': v, 'lr': rate(k), 'base': rate(k)} for k, v in groups.items()], weight_decay=.05)
    steps = a.epochs * (len(train) // a.batch)
    scaler = torch.amp.GradScaler('cuda')
    ema = copy.deepcopy(model).eval()
    best, done = -1, 0
    history = []
    for epoch in range(a.epochs):
        began, total = time.time(), 0
        model.train()
        order = rng.choice(train, size=len(train), replace=True, p=weight)
        for b in range(len(train) // a.batch):
            idx = order[b * a.batch:(b + 1) * a.batch]
            x = images.batch(idx, True, rng)
            lr = min(1, (done + 1) / (steps * .08)) * .5 * (1 + math.cos(math.pi * done / steps))
            for g in opt.param_groups:
                g['lr'] = g['base'] * lr
            with torch.autocast('cuda', dtype=torch.float16):
                logits = model(x)
                loss = 0
                for t in TASKS:
                    truth = torch.from_numpy(y[t][idx]).cuda()
                    if (truth >= 0).any():
                        loss = loss + F.cross_entropy(logits[t].float(), truth, ignore_index=-1, label_smoothing=.05)
            opt.zero_grad(set_to_none=True)
            scaler.scale(loss).backward()
            scaler.unscale_(opt)
            nn.utils.clip_grad_norm_(model.parameters(), 1.)
            scaler.step(opt)
            scaler.update()
            done += 1
            total += float(loss)
            with torch.no_grad():
                d = min(.998, (1 + done) / (10 + done))
                for pe, pm in zip(ema.parameters(), model.parameters()):
                    pe.lerp_(pm, 1 - d)
        res = accuracy(predict(ema, images, val), y, val)
        history.append({'epoch': epoch + 1, 'loss': total / (len(train) // a.batch), **res})
        print(f'epoch {epoch + 1}: loss {history[-1]["loss"]:.3f}  validation ' + '  '.join(f'{k} {v:.3f}' for k, v in res.items()) + f'  ({time.time() - began:.0f}s)', flush=True)
        if res['overall'] > best:
            best = res['overall']
            a.out.mkdir(parents=True, exist_ok=True)
            torch.save({k: v.half().cpu() if v.is_floating_point() else v.cpu() for k, v in ema.state_dict().items()}, a.out / 'model.pt')
            ema.vision.config.save_pretrained(a.out)
            (a.out / 'labels.json').write_text(json.dumps(labels, indent=1))
    (a.out / 'history.json').write_text(json.dumps({'args': {k: str(v) for k, v in vars(a).items()}, 'history': history}, indent=1))


if __name__ == '__main__':
    main()
