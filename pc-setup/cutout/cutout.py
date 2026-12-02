"""Cuts a piece of clothing out of a photo. Runs on this PC with ISNet (Apache 2.0). Use Anna/.venv."""
import io
import threading
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps

MODEL = Path(__file__).resolve().parents[1] / 'models' / 'cutout' / 'isnet-general-use.onnx'
_session, _lock = None, threading.Lock()


def session():
    global _session
    with _lock:
        if _session is None:
            o = ort.SessionOptions()
            o.enable_cpu_mem_arena = False            # gives memory back between photos
            o.intra_op_num_threads = 6
            _session = ort.InferenceSession(str(MODEL), o, providers=['CPUExecutionProvider'])
    return _session


def raw_mask(rgb):
    x = cv2.resize(rgb, (1024, 1024), interpolation=cv2.INTER_AREA).astype('f4') / 255 - .5
    with_session = session()
    out = with_session.run(None, {with_session.get_inputs()[0].name: x.transpose(2, 0, 1)[None]})[0][0, 0]
    out = (out - out.min()) / max(float(out.max() - out.min()), 1e-6)
    return cv2.resize(out, (rgb.shape[1], rgb.shape[0]), interpolation=cv2.INTER_LINEAR)


def quality(m):
    """Higher when the mask is confident, in one compact piece, and not cut off by the photo's edge."""
    solid = (m > .5).astype('u1')
    if solid.mean() < .02:
        return -1
    n, _, stats, _ = cv2.connectedComponentsWithStats(solid, 8)
    main = stats[1:, cv2.CC_STAT_AREA].max() / solid.sum()
    contours, _ = cv2.findContours(solid, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    big = max(contours, key=cv2.contourArea)
    compact = cv2.contourArea(big) / max(cv2.contourArea(cv2.convexHull(big)), 1)
    inside = np.zeros_like(solid); cv2.drawContours(inside, [big], -1, 1, -1)
    filled = solid[inside > 0].mean()
    unsure = ((m > .15) & (m < .85)).sum() / solid.sum()
    rim = np.concatenate([solid[0], solid[-1], solid[:, 0], solid[:, -1]]).mean()
    return .5 * main + .8 * compact + 1.0 * filled + .3 * min(solid.mean() / .25, 1) - 1.2 * unsure - 1.3 * rim


def best_mask(rgb):
    """Clothes that fill the photo confuse the model, so also try it with a margin and keep the better cut."""
    options = [(rgb, raw_mask(rgb))]
    h, w = rgb.shape[:2]
    edge = np.concatenate([rgb[:6].reshape(-1, 3), rgb[-6:].reshape(-1, 3), rgb[:, :6].reshape(-1, 3), rgb[:, -6:].reshape(-1, 3)])
    bright = edge.max(1)
    back = np.median(edge[bright >= np.percentile(bright, 55)], 0)
    for color in (back, np.array([236, 236, 234])):
        px, py = int(w * .16), int(h * .16)
        big = np.empty((h + 2 * py, w + 2 * px, 3), 'u1'); big[:] = color
        big[py:py + h, px:px + w] = rgb
        options.append((rgb, raw_mask(big)[py:py + h, px:px + w]))
    return max(options, key=lambda o: quality(o[1]))


def cut(image, size=720, fill=False):
    """Returns (RGBA image, info). info['ok'] is False when no clean garment was found."""
    image = ImageOps.exif_transpose(image)
    if image.mode in ('RGBA', 'LA', 'P'):
        flat = Image.new('RGB', image.size, 'white'); flat.paste(image.convert('RGBA'), mask=image.convert('RGBA').split()[3]); image = flat
    image = image.convert('RGB')
    image.thumbnail((1400, 1400), Image.Resampling.LANCZOS)
    rgb = np.asarray(image)
    rgb, m = best_mask(rgb)
    solid = (m > .5).astype('u1')
    n, labels, stats, _ = cv2.connectedComponentsWithStats(solid, 8)
    if n < 2:
        return None, {'ok': False, 'reason': 'No garment was found.'}
    areas = stats[1:, cv2.CC_STAT_AREA]
    keep = [i + 1 for i, a in enumerate(areas) if a > .06 * areas.max()]        # a pair of shoes stays a pair
    solid = np.isin(labels, keep).astype('u1')
    # fill pinholes, then pull the edge in a little so no background colour is left on it
    solid = cv2.morphologyEx(solid, cv2.MORPH_CLOSE, np.ones((5, 5), 'u1'))
    inv = 1 - solid
    hn, hl, hs, _ = cv2.connectedComponentsWithStats(inv, 4)
    for i in range(1, hn):
        if (hs[i, cv2.CC_STAT_AREA] < .0015 * solid.size and m[hl == i].mean() > .15) or (fill and hs[i, cv2.CC_STAT_AREA] < .03 * solid.size):
            solid[hl == i] = 1
    near = cv2.dilate(solid, np.ones((7, 7), 'u1'))
    soft = np.where(near > 0, np.clip((m - .35) / .5, 0, 1), 0) * np.maximum(solid, (m > .2) * near)
    soft = np.where(cv2.erode(solid, np.ones((7, 7), 'u1')) > 0, 1, soft)
    alpha = cv2.GaussianBlur(soft.astype('f4'), (0, 0), .8)
    alpha = np.clip((alpha - .12) / .80, 0, 1)
    # edge pixels take the colour of the cloth just inside them
    core = (cv2.erode(solid, np.ones((9, 9), 'u1')) > 0)
    inside = rgb.astype('f4') * core[..., None]
    w = cv2.GaussianBlur(core.astype('f4'), (0, 0), 4)[..., None]
    spread = cv2.GaussianBlur(inside, (0, 0), 4) / np.maximum(w, 1e-3)
    edge = np.clip((1 - cv2.GaussianBlur(core.astype('f4'), (0, 0), 1.5))[..., None], 0, 1) * (w > .02)
    color = rgb * (1 - edge * .75) + spread * edge * .75
    ys, xs = np.where(alpha > .08)
    if not len(ys):
        return None, {'ok': False, 'reason': 'No garment was found.'}
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    H, W = alpha.shape
    area = float(alpha.mean())
    touching = sum((alpha[0].mean() > .25, alpha[-1].mean() > .25, alpha[:, 0].mean() > .25, alpha[:, -1].mean() > .25))
    sure = float(np.abs(m[near > 0] - .5).mean() * 2)
    ok = .03 < area < .93 and touching < 3 and sure > .55
    rgba = np.dstack([np.clip(color, 0, 255), alpha * 255]).astype('u1')[y0:y1, x0:x1]
    out = Image.fromarray(rgba, 'RGBA')
    out.thumbnail((size, size), Image.Resampling.LANCZOS)
    return out, {'ok': bool(ok and quality(m) > 1.35), 'quality': round(float(quality(m)), 2), 'area': round(area, 3), 'edges': int(touching), 'sure': round(sure, 2),
                 **({} if ok and quality(m) > 1.35 else {'reason': 'The garment could not be separated cleanly. Try a plainer background with the whole piece in view.'})}


def webp(image, quality=84):
    b = io.BytesIO()
    image.save(b, 'WEBP', quality=quality, method=5)
    return b.getvalue()
