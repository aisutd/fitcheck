"""Final test on garments no model was tuned on: accuracy, bias gaps, and comparison with older models."""
import json
import sys
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F

import fairdata
from fairdata import ATTRIBUTES, ROOT, TASKS
from train_fair import OUT, FairModel, Images, predict, targets
from transformers import CLIPVisionConfig, CLIPVisionModelWithProjection

HERE = Path(__file__).resolve().parent
WEARERS = ('Women', 'Men', 'Children')


def load_model(folder=OUT):
    labels = json.loads((folder / 'labels.json').read_text())
    vision = CLIPVisionModelWithProjection(CLIPVisionConfig.from_pretrained(folder))
    model = FairModel(labels, vision)
    model.load_state_dict({k: v.float() if v.is_floating_point() else v for k, v in torch.load(folder / 'model.pt', weights_only=True).items()})
    return model.cuda().eval()


def temperature(p, truth):
    """One number per attribute so that '80% confident' is right about 80% of the time (fitted on validation)."""
    logp = torch.from_numpy(np.log(np.clip(p, 1e-8, 1)))
    y = torch.from_numpy(truth)
    ts = np.arange(.4, 3.01, .05)
    return float(ts[np.argmin([float(F.cross_entropy(logp / t, y)) for t in ts])])


def ece(conf, ok, bins=10):
    e = 0
    for lo in np.linspace(0, 1, bins, endpoint=False):
        m = (conf > lo) & (conf <= lo + 1 / bins)
        if m.any():
            e += m.mean() * abs(conf[m].mean() - ok[m].mean())
    return float(e)


def summary(correct, idx, who, garments):
    """correct[t]: array over idx with 1/0, or nan when there is no label."""
    out = {t: float(np.nanmean(correct[t])) for t in TASKS if t in correct}
    out['overall'] = float(np.mean([out[t] for t in ATTRIBUTES]))
    out['wearer'] = {w: {t: float(np.nanmean(correct[t][who == w])) for t in correct} | {'photos': int((who == w).sum())} for w in (*WEARERS, 'Unisex')}
    for w in out['wearer'].values():
        w['overall'] = float(np.mean([w[t] for t in ATTRIBUTES]))
    out['wearer_gap'] = {t: max(out['wearer'][w][t] for w in WEARERS) - min(out['wearer'][w][t] for w in WEARERS) for t in (*ATTRIBUTES, 'overall')}
    rng = np.random.default_rng(0)
    unique, inverse = np.unique(garments, return_inverse=True)
    boots = []
    for _ in range(500):
        w = np.bincount(rng.integers(0, len(unique), len(unique)), minlength=len(unique))[inverse].astype(float)
        boots.append(np.mean([np.nansum(correct[t] * w) / np.sum(w[~np.isnan(correct[t])]) for t in ATTRIBUTES]))
    out['overall_95_range'] = [float(np.percentile(boots, 2.5)), float(np.percentile(boots, 97.5))]
    return out


def show(name, s):
    print(f"\n{name}\n  overall {s['overall']:.1%} (95% range {s['overall_95_range'][0]:.1%}-{s['overall_95_range'][1]:.1%})  " + '  '.join(f'{t} {s[t]:.1%}' for t in TASKS if t in s))
    for w, v in s['wearer'].items():
        print(f"    {w:9s} n={v['photos']:5d} overall {v['overall']:.1%}  " + '  '.join(f'{t} {v[t]:.1%}' for t in ATTRIBUTES))
    print('    gap between women/men/children: ' + '  '.join(f'{t} {v * 100:.1f}' for t, v in s['wearer_gap'].items()) + ' points')


def main():
    rows, labels = fairdata.load()
    split = np.array([r['split'] for r in rows])
    val, test = np.where(split == 'validation')[0], np.where(split == 'test')[0]
    y = targets(rows, labels)
    images = Images()
    model = load_model()
    pv, pt = predict(model, images, val), predict(model, images, test)
    who = np.array([rows[i]['wearer'] for i in test])
    garments = np.array([rows[i]['garment'] for i in test])
    side = np.array([rows[i]['side'] for i in test])
    temps = {t: temperature(pv[t][y[t][val] >= 0], y[t][val][y[t][val] >= 0]) for t in TASKS}
    correct = {}
    report = {'temperatures': temps, 'calibration_error': {}, 'per_label': {}}
    for t in TASKS:
        truth = y[t][test]
        ok = np.where(truth >= 0, pt[t].argmax(1) == truth, np.nan).astype(float)
        correct[t] = ok
        q = np.log(np.clip(pt[t], 1e-8, 1)) / temps[t]
        q = np.exp(q - q.max(1, keepdims=True)); q /= q.sum(1, keepdims=True)
        m = truth >= 0
        report['calibration_error'][t] = ece(q.max(1)[m], ok[m])
        report['per_label'][t] = {labels[t][c]: {'photos': int((truth == c).sum()), 'accuracy': float(ok[truth == c].mean())} for c in range(len(labels[t])) if (truth == c).any()}
    report['new model'] = summary(correct, test, who, garments)
    report['new model']['front photos only'] = float(np.mean([np.nanmean(correct[t][side == 'front']) for t in ATTRIBUTES]))
    show('NEW MODEL (all test photos)', report['new model'])
    print('  front photos only:', f"{report['new model']['front photos only']:.1%}", ' calibration error', {t: round(v, 3) for t, v in report['calibration_error'].items()})
    for t in TASKS:
        print(f'  {t}: ' + ', '.join(f"{k} {v['accuracy']:.0%} (n={v['photos']})" for k, v in sorted(report['per_label'][t].items(), key=lambda kv: kv[1]['accuracy'])))

    # Always answering the most common label: how much of the score is free?
    base = {t: np.where(y[t][test] >= 0, y[t][test] == np.bincount(y[t][split == 'train'][y[t][split == 'train'] >= 0]).argmax(), np.nan).astype(float) for t in TASKS}
    report['most common label'] = summary(base, test, who, garments)
    print(f"\nAlways the most common label: overall {report['most common label']['overall']:.1%}  " + '  '.join(f"{t} {report['most common label'][t]:.1%}" for t in TASKS))

    # Ashish's original model, only on labels it is able to answer.
    sys.path.insert(0, str(HERE.parent / 'AI-bias-Rating' / 'ml'))
    sys.dont_write_bytecode = True
    from fitcheck_model import load_artifacts
    from transformers import AutoImageProcessor
    art = HERE.parent / 'AI-bias-Rating' / 'ml' / 'artifacts' / 'fitcheck-mobilenet-v2'
    old, meta = load_artifacts(art, torch.device('cuda'))
    proc = AutoImageProcessor.from_pretrained(art, local_files_only=True)
    M = {'category': {'dress': 'Dresses', 'hoodie': 'Outerwear', 'jacket': 'Outerwear', 'windbreaker': 'Outerwear', 'suit': 'Outerwear', 'knitwear': 'Tops', 'sweater': 'Tops', 'shirt': 'Tops', 't-shirt': 'Tops'},
         'color': {'black': 'Black', 'blue': 'Blue', 'white': 'White', 'grey': 'Gray', 'charcoal': 'Gray', 'dark plum': 'Purple', 'mustard': 'Yellow', 'yellow': 'Yellow', 'orange': 'Orange', 'red': 'Red'},
         'material': {'cotton': 'Cotton', 'denim': 'Denim', 'rayon': 'Viscose', 'bamboo': 'Viscose', 'polyester': 'Synthetic', 'acrylic': 'Synthetic', 'fleece': 'Synthetic', 'gore-tex': 'Synthetic', 'silk': 'Silk', 'wool': 'Wool', 'cashmere': 'Wool', 'tweed': 'Wool'},
         'pattern': {'floral': 'Floral', 'floral print': 'Floral', 'striped': 'Striped', 'stripes': 'Striped', 'pinstripe': 'Striped', 'plaid': 'Plaid', 'tartan': 'Plaid', 'checkered': 'Plaid', 'windowpane': 'Plaid', 'polka dot': 'Polka Dot', 'logo': 'Graphic', 'lace': 'Lace',
                     **dict.fromkeys(['geometric', 'animal print', 'abstract', 'paisley', 'camouflage', 'chevron', 'mosaic', 'diamond', 'houndstooth', 'fair isle', 'tie-dye', 'herringbone', 'colorblock', 'intarsia'], 'Patterned')}}
    preds = {t: [] for t in ATTRIBUTES}
    mean, std = (torch.tensor(v, device='cuda').view(1, 3, 1, 1) for v in (proc.image_mean, proc.image_std))
    from train_fair import MEAN, STD
    with torch.inference_mode():
        for part in np.array_split(test, 26):
            x = images.batch(part, False, None) * STD.cuda() + MEAN.cuda()
            logits = old((x - mean) / std)
            for t in ATTRIBUTES:
                preds[t] += [meta['labelMaps'][t][i] for i in logits[t].argmax(-1).tolist()]
    res = {}
    for t in ATTRIBUTES:
        can = set(M[t].values())
        truth = [rows[i][t] for i in test]
        keep = [n for n, v in enumerate(truth) if v in can]
        res[t] = float(np.mean([M[t].get(preds[t][n].lower()) == truth[n] for n in keep]))
        ours = float(np.mean([correct[t][n] for n in keep]))
        res[t + '_new_model_same_photos'] = ours
        res[t + '_photos'] = len(keep)
    res['overall'] = float(np.mean([res[t] for t in ATTRIBUTES]))
    res['overall_new_model_same_photos'] = float(np.mean([res[t + '_new_model_same_photos'] for t in ATTRIBUTES]))
    report["Ashish's original model (only labels it can answer)"] = res
    print("\nAshish's original MobileNet vs new model, same photos, only labels the original can answer:")
    print('  ' + '  '.join(f"{t} {res[t]:.1%} -> {res[t + '_new_model_same_photos']:.1%} (n={res[t + '_photos']})" for t in ATTRIBUTES) + f"   overall {res['overall']:.1%} -> {res['overall_new_model_same_photos']:.1%}")
    (HERE / 'fair_report.json').write_text(json.dumps(report, indent=1))


if __name__ == '__main__':
    main()
