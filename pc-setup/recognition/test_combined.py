"""Held-out test of the combined recognition. Design/material use only garments Steven's training never saw."""
import collections
import json
import sys

import numpy as np
import combined as cb
import fairdata
from fashion_labels import CATEGORY_LABELS

ROOT = cb.ROOT
sys.path.insert(0, str(cb.HERE))
import design_material as dm


def used(field, meta):
    keep = []
    for stamp, side, pattern, kind, fabric in meta:
        name = (None if dm.DESIGN.get(pattern) in ('Graphic', 'Embroidered') and side == 'back' else dm.DESIGN.get(pattern)) if field == 'design' else dm.material(fabric, kind)
        keep.append(name)
    count = collections.Counter(k for k in keep if k)
    ok = np.array([bool(k) and count[k] >= 15 for k in keep])
    unique = np.array(sorted(set(meta[ok, 0])))
    np.random.default_rng(42).shuffle(unique)
    return set(unique[:int(np.ceil(.85 * len(unique)))])


def main():
    rows, labels = fairdata.load()
    data = np.load(dm.CACHE)
    meta, X = data['meta'], data['x']
    c = cb.Combined()
    test = [i for i, r in enumerate(rows) if r['split'] == 'test']
    probs = np.load(cb.ROOT / 'Ashish' / 'data' / 'test_probs.npz')
    assert probs['index'].tolist() == test
    seen = {'pattern': used('design', meta), 'material': used('material', meta)}
    gate, hit, who = 0, {t: [] for t in fairdata.TASKS}, []
    for n, i in enumerate(test):
        g = {t: cb.softmax(np.log(np.clip(probs[t][n], 1e-8, 1)) / c.temps[t]) for t in fairdata.TASKS}
        merged = c.merge(g, X[i, 1].astype(np.float32))
        if merged is None:
            gate += 1
            out = {}
        else:
            out = merged[0]
        r = rows[i]
        for t in fairdata.TASKS:
            truth = r[t]
            if truth not in labels[t] or r['garment'] in seen.get(t, ()):
                hit[t].append(np.nan)
                continue
            got = {'pattern': out.get('design'), 'material': out.get('family')}.get(t, out.get(t))
            if t == 'material' and out.get('material') in cb.KEEP_FABRIC:
                got = None
            hit[t].append(float(got == truth))
        who.append(r['wearer'])
    who = np.array(who)
    print('clothing wrongly treated as shoes/suit:', gate, 'of', len(test))
    report = {'wrongly treated as shoes or suit': [gate, len(test)]}
    for t in fairdata.TASKS:
        h = np.array(hit[t])
        report[t] = {'photos': int((~np.isnan(h)).sum()), 'accuracy': float(np.nanmean(h)), 'by wearer': {w: float(np.nanmean(h[who == w])) for w in ('Women', 'Men', 'Children')}}
        print(f"  {t:9s} {np.nanmean(h):.1%} (n={report[t]['photos']})  " + '  '.join(f'{w} {v:.1%}' for w, v in report[t]['by wearer'].items()))
    print('  overall', f"{np.mean([report[t]['accuracy'] for t in fairdata.ATTRIBUTES]):.1%}")
    (cb.HERE / 'combined_report.json').write_text(json.dumps(report, indent=1)) if False else (cb.HERE / 'combined_recognition_report.json').write_text(json.dumps(report, indent=1))


if __name__ == '__main__':
    main()
