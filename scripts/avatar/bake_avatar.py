"""Sculpts FitCheck's avatar as smooth surfaces and writes src/features/avatar/avatarMeshData.js.

No downloaded models: every surface below is defined by formulas (signed distances, in meters,
floor at y = 0, facing +z) and turned into triangles with surface nets. Needs only numpy.
"""
import base64
import json
import sys
from pathlib import Path

import numpy as np

OUT = Path(__file__).resolve().parents[2] / 'src/features/avatar/avatarMeshData.js'
SCALE, FLOOR = 1.47, -1.24          # meters -> scene units
F = np.float32


def v(*a):
    return np.array(a, F)


def length(p):
    return np.sqrt(np.sum(p * p, axis=-1))


def smin(a, b, k):
    h = np.clip(.5 + .5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


def ellipsoid(p, c, r, rot=None):
    q = p - v(*c)
    if rot is not None:
        q = q @ rot
    r = v(*r)
    k0 = length(q / r)
    k1 = length(q / (r * r))
    return np.where(k1 > 1e-9, k0 * (k0 - 1) / np.maximum(k1, 1e-9), -r.min())


def cone(p, a, b, ra, rb, squash=None):
    """Capsule whose radius blends from ra to rb. squash=(sx,sz) flattens the section."""
    a, b = v(*a), v(*b)
    pa, ba = p - a, b - a
    h = np.clip((pa @ ba) / (ba @ ba), 0, 1)
    d = pa - h[..., None] * ba
    r = ra + (rb - ra) * h
    if squash is None:
        return length(d) - r
    s = v(squash[0], 1, squash[1])
    return (length(d / s) - r) * min(squash)


def path(p, pts, radii, k=None, squash=None):
    out = None
    for (a, b, ra, rb) in zip(pts[:-1], pts[1:], radii[:-1], radii[1:]):
        d = cone(p, a, b, ra, rb, squash)
        out = d if out is None else (np.minimum(out, d) if k is None else smin(out, d, k))
    return out


def rounded_box(p, c, half, r):
    q = np.abs(p - v(*c)) - (v(*half) - r)
    return length(np.maximum(q, 0)) + np.minimum(q.max(-1), 0) - r


def rot(axis, deg):
    t = np.radians(deg); c, s = np.cos(t), np.sin(t)
    m = {'x': [[1, 0, 0], [0, c, -s], [0, s, c]], 'y': [[c, 0, s], [0, 1, 0], [-s, 0, c]], 'z': [[c, -s, 0], [s, c, 0], [0, 0, 1]]}[axis]
    return np.array(m, F).T


def sym(p):
    return np.concatenate([np.abs(p[..., :1]), p[..., 1:]], -1)


# Value noise, for cloth and hair variation.
_perm = np.random.RandomState(7).rand(64, 64, 64).astype(F)


def noise(p):
    i = np.floor(p).astype(int); f = p - i; f = f * f * (3 - 2 * f)
    out = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (f[..., 0] if dx else 1 - f[..., 0]) * (f[..., 1] if dy else 1 - f[..., 1]) * (f[..., 2] if dz else 1 - f[..., 2])
                out = out + w * _perm[(i[..., 0] + dx) % 64, (i[..., 1] + dy) % 64, (i[..., 2] + dz) % 64]
    return out * 2 - 1


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- body
SH, EL, WR = (.176, 1.398, -.016), (.232, 1.118, -.030), (.254, .878, .030)
HIP, KNEE, ANK = (.083, .93, .0), (.094, .50, .006), (.098, .085, -.028)
EYE = (.0315, 1.634, .0655)


def skull(p):
    q = sym(p)
    d = ellipsoid(q, (0, 1.662, -.010), (.0725, .0885, .0925))
    d = smin(d, ellipsoid(q, (0, 1.600, .022), (.0555, .078, .058)), .035)
    d = smin(d, ellipsoid(q, (.0, 1.585, -.030), (.052, .060, .060)), .030)
    d = smin(d, cone(q, (.0515, 1.594, -.008), (.015, 1.539, .060), .0155, .0145), .028)     # jaw
    d = smin(d, ellipsoid(q, (0, 1.5365, .066), (.019, .0150, .0150)), .022)                 # chin
    return d


def head(p):
    q = sym(p)
    d = skull(p)
    d = smin(d, ellipsoid(q, (.0400, 1.606, .054), (.024, .020, .017)), .034)                # cheekbone
    d = smin(d, ellipsoid(q, (.0310, 1.576, .046), (.022, .028, .021)), .034)                # cheek
    d = smin(d, cone(q, (.012, 1.6535, .0790), (.046, 1.6535, .0640), .0085, .0075), .018)    # brow
    d = smax(d, -ellipsoid(q, (.0330, 1.6365, .0915), (.0205, .0115, .0125)), .018)           # socket
    d = smin(d, ellipsoid(q, EYE, (.0158, .0150, .0152)), .0045)                              # lids
    opening = ellipsoid(q, (.0315, 1.6334, .0800), (.0148, .0061, .020), rot('z', -3))
    d = smax(d, -opening, .0016)
    lid = cone(q, (.0185, 1.6372, .0790), (.0315, 1.6424, .0818), .0022, .0026)
    lid = np.minimum(lid, cone(q, (.0315, 1.6424, .0818), (.0452, 1.6368, .0722), .0026, .0018))
    d = smin(d, lid, .004)
    # nose
    d = smin(d, cone(q, (0, 1.6440, .0780), (0, 1.6050, .0990), .0068, .0088), .013)
    d = smin(d, ellipsoid(q, (0, 1.5985, .1000), (.0100, .0092, .0105)), .008)
    d = smin(d, ellipsoid(q, (.0118, 1.5945, .0905), (.0076, .0070, .0090)), .006)
    d = smax(d, -ellipsoid(q, (.0066, 1.5872, .0960), (.0036, .0040, .0056)), .003)
    # mouth
    d = smin(d, ellipsoid(q, (0, 1.5650, .0740), (.0290, .0170, .0135)), .018)
    up = np.minimum(cone(q, (.0035, 1.5700, .0880), (.0150, 1.5683, .0838), .0045, .0040), cone(q, (.0150, 1.5686, .0832), (.0228, 1.5676, .0768), .0040, .0026))
    low = np.minimum(cone(q, (0, 1.5605, .0870), (.0120, 1.5615, .0838), .0056, .0050), cone(q, (.0120, 1.5618, .0834), (.0220, 1.5660, .0772), .0050, .0028))
    d = smin(d, up, .0045)
    d = smin(d, low, .0050)
    line = np.minimum(cone(q, (0, 1.5660, .0945), (.0130, 1.5660, .0900), .0016, .0016), cone(q, (.0130, 1.5661, .0893), (.0230, 1.5673, .0820), .0015, .0009))
    d = smax(d, -line, .0034)
    d = smax(d, -cone(q, (0, 1.5850, .0960), (0, 1.5755, .0935), .0022, .0026), .006)         # philtrum
    d = smax(d, -ellipsoid(q, (0, 1.5500, .0870), (.014, .0040, .0060)), .010)                # under lip
    return smin(d, ear(p), .007)


def ear(p):
    q = sym(p)
    er = rot('y', 22) @ rot('x', -10)
    ear = ellipsoid(q, (.0760, 1.6270, -.0120), (.0080, .0300, .0185), er)
    ear = smin(ear, ellipsoid(q, (.0715, 1.6030, -.0040), (.0068, .0095, .0085)), .008)
    ear = smax(ear, -ellipsoid(q, (.0840, 1.6290, -.0075), (.0055, .0200, .0105), er), .004)
    return ear


def neck(p):
    q = sym(p)
    d = cone(q, (0, 1.560, -.024), (0, 1.455, -.026), .0495, .0560)
    d = smin(d, cone(q, (.046, 1.592, -.026), (.013, 1.462, .026), .0125, .0100), .022)
    d = smin(d, ellipsoid(q, (0, 1.522, .0235), (.0085, .0120, .0075)), .014)
    return d


def torso(p):
    q = sym(p)
    d = ellipsoid(q, (0, 1.300, -.004), (.150, .165, .098))
    d = smin(d, cone(q, (0, 1.418, -.022), (.160, 1.408, -.018), .052, .046), .060)
    d = smin(d, cone(q, (.020, 1.505, -.042), (.150, 1.430, -.030), .034, .028), .050)        # trapezius
    d = smin(d, ellipsoid(q, (0, 1.120, .002), (.126, .150, .086)), .060)
    d = smin(d, ellipsoid(q, (0, .965, -.006), (.152, .120, .102)), .060)
    d = smin(d, ellipsoid(q, (.068, 1.318, .058), (.070, .055, .038)), .040)
    d = smin(d, ellipsoid(q, (.064, .930, -.048), (.072, .080, .060)), .040)
    d = smin(d, cone(q, (.018, 1.432, .052), (.140, 1.440, .012), .0085, .0085), .022)        # collarbone
    return d


def arm(p):
    q = sym(p)
    d = ellipsoid(q, (.181, 1.388, -.016), (.050, .062, .050))
    d = smin(d, cone(q, SH, EL, .0435, .0350), .030)
    d = smin(d, ellipsoid(q, (.212, 1.265, -.004), (.034, .075, .036)), .030)
    d = smin(d, path(q, [EL, (.246, 1.030, -.012), WR], [.0355, .0385, .0245]), .020)
    return smin(d, hand(q), .016)


def hand(q):
    # Palm faces the thigh. Fingers run down, thumb forward.
    q = q + v(.018, 0, 0)
    d = ellipsoid(q, (.2765, .828, .0400), (.0155, .0480, .0360), rot('x', 6))
    d = smin(d, cone(q, (.273, .872, .032), (.276, .835, .038), .0245, .0240, (.72, 1.0)), .014)
    for z, y, ln, r in ((.0690, .7920, .072, .0086), (.0520, .7850, .081, .0090), (.0345, .7850, .075, .0087), (.0180, .7910, .059, .0078)):
        a = (.2790, y, z); m = (.2800, y - ln * .48, z + .003); e = (.2685, y - ln * .97, z + .003)
        d = smin(d, path(q, [a, m, e], [r, r * .92, r * .78]), .0075)
    d = smin(d, path(q, [(.2730, .8560, .0620), (.2700, .8220, .0850), (.2640, .7880, .0920)], [.0140, .0108, .0086]), .012)
    return d


def leg(p):
    q = sym(p)
    d = cone(q, HIP, KNEE, .0790, .0520)
    d = smin(d, ellipsoid(q, (.092, .70, .022), (.060, .160, .058)), .040)
    d = smin(d, path(q, [KNEE, (.098, .36, -.016), ANK], [.0490, .0475, .0310]), .030)
    d = smin(d, ellipsoid(q, (.094, .385, -.036), (.043, .100, .038)), .030)
    d = smin(d, ellipsoid(q, (.094, .505, .042), (.030, .036, .020)), .024)
    return d


def skin(p):
    d = smin(head(p), neck(p), .022)
    d = smin(d, torso(p), .030)
    d = smin(d, arm(p), .028)
    return smin(d, leg(p), .035)


# ---------------------------------------------------------------- clothes
def folds(p, scale, amount, stretch=(1, 1, 1)):
    n = noise(p * v(*stretch) * scale + 11.3)
    n2 = noise(p * v(*stretch) * scale * 2.1 + 3.7)
    ridge = 1 - 2 * np.abs(n)                       # soft creases rather than lumps
    return amount * (.75 * ridge + .35 * n2)


def shirt_torso(p, loose=0.0):
    q = sym(p)
    d = ellipsoid(q, (0, 1.300, -.004), (.160 + loose, .172, .108 + loose))
    d = smin(d, cone(q, (0, 1.418, -.022), (.160, 1.408, -.018), .058 + loose, .052 + loose), .060)
    d = smin(d, cone(q, (.020, 1.492, -.040), (.150, 1.432, -.030), .036 + loose, .033 + loose), .050)
    d = smin(d, ellipsoid(q, (.066, 1.318, .054), (.075, .062, .044 + loose)), .050)
    d = smin(d, ellipsoid(q, (0, 1.130, .002), (.142 + loose, .200, .098 + loose)), .070)
    d = smin(d, cone(q, (0, 1.06, 0), (0, .80, -.004), .148 + loose, .164 + loose, (1.0, .72)), .080)
    return d


def hips(p, loose=0.0):
    q = sym(p)
    d = ellipsoid(q, (0, .965, -.006), (.158, .125, .108))
    d = smin(d, ellipsoid(q, (.064, .930, -.046), (.078, .085, .064)), .060)
    return smin(d, cone(q, HIP, KNEE, .0850, .0700), .070) - loose


def collar_cut(p):
    """Positive inside the neck opening."""
    q = sym(p)
    return -cone(q, (0, 1.474, .020), (0, 1.600, -.040), .0560, .0640, (1.12, 1.0))


def shirt(p, sleeve, loose=0.0, hem=.885):
    q = sym(p)
    body = smin(shirt_torso(p, loose), torso(p) - .0085 - loose, .020)
    body = smin(body, cone(q, (0, 1.27, -.002), (0, .80, -.006), .130 + loose, .156 + loose, (1.0, .70)), .070)
    body = smin(body, np.maximum(hips(p, .0085 + loose), p[..., 1] - 1.04), .085)
    creases = folds(q, 13, .0042, (.75, .42, .75)) * step(1.36, 1.12, p[..., 1])
    creases = creases + .0034 * np.sin(p[..., 1] * 46 + p[..., 0] * 26 + 5 * noise(p * 6)) * step(.06, .15, q[..., 0]) * step(1.24, 1.10, p[..., 1]) * step(.94, 1.0, p[..., 1])
    creases = creases + .0048 * np.sin((q[..., 0] * .8 - p[..., 1]) * 85 + 3 * noise(p * 9)) * np.exp(-((q[..., 0] - .150) ** 2 + (p[..., 1] - 1.31) ** 2) / .0030)
    a, e, w = np.array(SH), np.array(EL), np.array(WR)
    if sleeve == 'short':
        end = a + (e - a) * .60
        r0, r1 = .060 + loose, .066 + loose
        arm_d = path(q, [tuple(a), tuple(end)], [r0, r1])
        axis = (e - a) / np.linalg.norm(e - a)
        cut = (q - end.astype(F)) @ axis.astype(F)
        arm_d = arm_d - folds(q, 20, .0028, (.6, 1.5, .8)) * step(0, -.05, cut)
        arm_d = smax(arm_d, cut, .006)
        hollow = np.maximum(cone(q, tuple(end - axis * .022), tuple(end + axis * .05), r1 - .020, r1 - .018), -cut - .022)
    else:
        mid = np.array([.247, 1.030, -.012])
        arm_d = path(q, [tuple(a), tuple(e), tuple(mid), tuple(w)], [.056 + loose, .050 + loose, .049 + loose, .036 + loose], .02)
        along = np.clip((q - a.astype(F)) @ ((w - a) / np.linalg.norm(w - a)).astype(F) / np.linalg.norm(w - a), 0, 1)
        rings = np.sin(along * 92 + 4 * noise(q * 11)) * (.0038 * np.exp(-((along - .52) / .09) ** 2) + .0032 * np.exp(-((along - .90) / .07) ** 2))
        arm_d = arm_d - rings - folds(q, 18, .0026, (1.2, .6, 1.2))
        axis = (w - mid) / np.linalg.norm(w - mid)
        cut = (q - (w + axis * .006).astype(F)) @ axis.astype(F)
        arm_d = smax(arm_d, cut, .006)
        hollow = cone(q, tuple(w - axis * .02), tuple(w + axis * .05), .029 + loose, .031 + loose)
    d = smin(body, arm_d, .034)
    d = d - creases * step(.0, .03, p[..., 1] - hem)
    d = smax(d, hem - p[..., 1] - .010 * np.cos(p[..., 0] * 8), .007)
    d = np.maximum(d, -hollow)
    c = collar_cut(p)
    if loose == 0:                                                      # ribbed neckband
        d = d - .0030 * step(-.0220, -.0185, c) - .0006 * np.sin(np.arctan2(p[..., 0], p[..., 2] + .01) * 150) * step(-.0220, -.0185, c)
    return smax(d, c, .009)


def tee(p):
    return shirt(p, 'short')


def long_tee(p):
    return shirt(p, 'long')


def jacket(p):
    q = sym(p)
    d = shirt(p, 'long', .016, .835)
    # open front, wider toward the hem
    gap = .028 + .050 * step(1.42, .84, p[..., 1]) + .018 * step(1.30, 1.46, p[..., 1])
    opening = np.maximum(q[..., 0] - gap, -p[..., 2] + .01)
    inner = shirt_torso(p, .0055)
    d = np.maximum(d, -np.maximum(inner, -(1.9 - p[..., 1])))
    d = smax(d, -opening, .006)
    # folded collar
    c = (p - v(0, 1.468, .004)) @ v(0, .93, .37)
    ring = length(np.stack([length((p - v(0, 0, -.024))[..., [0, 2]] * v(1, .92)) - .080, c * .55], -1)) - .0120
    d = smin(d, smax(ring, -opening, .004), .010)
    lapel = cone(q, (.052, 1.452, .052), (.066, 1.270, .118), .012, .010, (1.5, .6))
    d = smin(d, smax(lapel, -(q[..., 0] - gap), .004), .012)
    return smax(d, collar_cut(p) + .004, .004)


def pants(p, short=False):
    q = sym(p)
    d = ellipsoid(q, (0, .965, -.006), (.158, .125, .108))
    d = smin(d, ellipsoid(q, (.064, .930, -.046), (.078, .085, .064)), .060)
    d = smin(d, ellipsoid(q, (0, 1.02, 0), (.138, .09, .096)), .04)
    if short:
        end = (.104, .545, .006)
        legs = cone(q, HIP, end, .0930, .0925)
        legs = smin(legs, ellipsoid(q, (.094, .72, .018), (.080, .16, .080)), .03)
        legs = legs - folds(q, 14, .0042, (1.1, .55, 1.1))
        legs = smax(legs, .545 - p[..., 1], .006)
        hollow = cone(q, (.101, .58, .006), (.106, .48, .006), .0800, .0830)
    else:
        legs = path(q, [HIP, KNEE, (.103, .10, -.018)], [.0845, .0690, .0665], .04)
        legs = smin(legs, ellipsoid(q, (.092, .70, .020), (.067, .17, .066)), .04)
        y = p[..., 1]
        rings = np.sin(y * 105 + 3.6 * noise(q * 9) + q[..., 2] * 16)
        legs = legs - rings * (.0062 * np.exp(-((y - .135) / .055) ** 2) + .0040 * np.exp(-((y - .50) / .060) ** 2) * step(.03, -.03, p[..., 2]))
        legs = legs - folds(q, 12, .0036, (1.1, .45, 1.1))
        legs = smax(legs, .050 - y, .006)
        hollow = cone(q, (.103, .075, -.016), (.104, .0, -.012), .052, .054)
    # crease rays from the crotch
    r = np.stack([q[..., 0] - .012, p[..., 1] - .862], -1)
    ang = np.arctan2(r[..., 1], r[..., 0])
    rays = .0046 * np.sin(ang * 11 + 2) * np.exp(-(length(r) / .085) ** 2) * step(-.02, .06, p[..., 2])
    d = smin(d, legs, .045) - rays
    d = np.maximum(d, -hollow)
    d = smax(d, p[..., 1] - 1.035, .006)
    # inseam keeps the legs apart
    return smax(d, -(np.maximum(q[..., 0] - .007, p[..., 1] - .815) + .0), .012)


def shorts(p):
    return pants(p, True)


def foot(p):
    q = sym(p)
    t = np.clip((q[..., 2] + .10) / .30, 0, 1)
    cx = .102 + .016 * t
    half = .036 + .013 * np.sin(np.pi * np.clip(t * 1.05, 0, 1)) + .004 * t
    return q, t, cx, half


def sole(p):
    q, t, cx, half = foot(p)
    s = np.stack([q[..., 0] - cx, q[..., 2] - .046], -1)
    flat = length(s / np.stack([half + .006, np.full_like(half, .142)], -1))
    edge = (flat - 1) * .046
    top = p[..., 1] - (.030 + .006 * step(.6, 1, t))
    return smax(smax(edge, top, .006), -(p[..., 1] - .002 - .010 * step(.80, 1, t) ** 2), .004)


def shoe(p):
    q, t, cx, half = foot(p)
    d = path(q, [(.101, .058, -.052), (.108, .066, .010), (.115, .046, .095), (.119, .040, .140)], [.0385, .0440, .0400, .0320], .05, (1.0, 1.0))
    d = smin(d, cone(q, (.100, .060, -.045), (.099, .105, -.032), .0370, .0400), .03)          # ankle
    d = smin(d, cone(q, (.106, .098, .010), (.113, .066, .082), .0180, .0150, (1.5, 1.0)), .012)  # tongue
    for z, y in ((.022, .104), (.044, .0945), (.066, .0840), (.086, .0735)):                    # laces
        d = smin(d, cone(q, (.092, y - .004, z), (.130, y - .004, z + .003), .0032, .0032), .0016)
    d = smax(d, p[..., 1] - .104, .004)
    d = np.maximum(d, -cone(q, (.0995, .085, -.032), (.099, .14, -.032), .0310, .0340))
    return smax(d, .026 - p[..., 1], .004)


# ---------------------------------------------------------------- hair
def scalp(p):
    return skull(p)


def hairline(p):
    """Positive where hair grows."""
    q = sym(p)
    y, z = p[..., 1], p[..., 2]
    front = 1.6950 + .0030 * np.cos(q[..., 0] * 60) - .55 * q[..., 0] * step(.045, .075, q[..., 0])
    side = 1.6280 + .06 * step(-.02, .04, z)
    need = np.where(z > .03, front, side * 1.0)
    need = need + (front - need) * step(.015, .050, z)
    need = need - .052 * step(.0, -.05, z)
    return y - need


def strand_field(p, freq, center=(.018, 1.742, -.030)):
    """Fine grooves that run away from the crown, like combed hair."""
    r = p - v(*center)
    az = np.arctan2(r[..., 0], r[..., 2])
    wob = noise(p * 22) * .9 + noise(p * 48) * .35
    return .62 * np.abs(np.sin(az * freq + wob * 2.1)) + .38 * np.abs(np.sin(az * freq * 2.7 + wob * 3.4))


def hair_short(p):
    q = sym(p)
    top = step(1.63, 1.745, p[..., 1])
    thick = .0085 + .0150 * top + .0060 * step(.02, .08, p[..., 2]) * top
    d = scalp(p) - thick
    # swept fringe
    for i, x0 in enumerate((-.052, -.036, -.019, -.002, .015, .032, .047)):
        dome = 1.662 + .0885 * np.sqrt(max(1 - (x0 / .0745) ** 2, .05))
        front = .082 * np.sqrt(max(1 - (x0 / .074) ** 2, .1)) + .004
        lock = path(p, [(x0 * .8 + .010, dome + .006, .010), (x0, dome - .004, .048), (x0 * 1.06 - .006, dome - .026 - .003 * (i % 2), front * .90), (x0 * 1.10 - .012, 1.7035 + .004 * (i % 3), front)],
                    [.0130, .0150, .0130, .0050], .012)
        d = smin(d, lock, .014)
    d = smax(d, -(hairline(p) + .004 * noise(p * 60)) * .75, .007)
    d = np.maximum(d, -(ear(p) - .0030))
    d = smax(d, -np.maximum(1.640 - p[..., 1], p[..., 2] + .010), .006) if False else smax(d, np.minimum(1.652 - p[..., 1], p[..., 2] + .022), .006)
    d = d + (strand_field(p, 26) - .5) * .0034
    return np.maximum(d, -(head(p) + .006))


def hair_long(p):
    q = sym(p)
    d = scalp(p) - (.0120 + .0100 * step(1.64, 1.74, p[..., 1]))
    part = np.exp(-((p[..., 0] - .006) / .0045) ** 2) * step(1.70, 1.73, p[..., 1]) * step(-.04, .0, p[..., 2])
    d = d + part * .0055
    d = smax(d, -(hairline(p)) * .75, .006)
    back = path(p, [(0, 1.690, -.050), (0, 1.560, -.074), (0, 1.440, -.092), (0, 1.335, -.088)], [.074, .072, .078, .060], .05, (1.25, .55))
    side = path(q, [(.030, 1.735, .040), (.066, 1.690, .046), (.080, 1.620, .022), (.084, 1.520, .012), (.096, 1.420, .024), (.094, 1.345, .034)],
                [.0150, .0210, .0230, .0240, .0250, .0110], .02)
    side = smin(side, path(q, [(.060, 1.700, -.010), (.082, 1.610, -.025), (.090, 1.500, -.040), (.098, 1.380, -.040)], [.024, .028, .032, .022], .03), .025)
    wave = .0060 * np.sin(p[..., 1] * 46 + np.abs(p[..., 0]) * 30 + 1.2) * step(1.60, 1.46, p[..., 1])
    d = smin(d, smin(back, side, .030) - wave, .022)
    d = smax(d, -(p[..., 1] - 1.318 - .018 * noise(p * v(45, 4, 45))), .010)
    az = np.arctan2(p[..., 0], p[..., 2] + .02)
    fall = .5 * np.abs(np.sin(az * 30 + 2.2 * noise(p * v(20, 6, 20)))) + .5 * np.abs(np.sin(az * 74 + 3 * noise(p * v(30, 8, 30))))
    grooves = np.where(p[..., 1] > 1.70, strand_field(p, 24, (.006, 1.75, -.02)), fall)
    d = d + (grooves - .5) * .0042
    face = np.maximum(ellipsoid(q, (0, 1.612, .090), (.0640, .098, .085)), -(p[..., 2] - .0))
    d = smax(d, -face, .010)
    body = np.minimum(torso(p), neck(p)) - .012
    return np.maximum(np.maximum(d, -(head(p) + .004)), -body)


_rs = np.random.RandomState(4)
_curls = []
while len(_curls) < 330:
    n = _rs.normal(size=3); n /= np.linalg.norm(n)
    c = np.array([0, 1.655, -.012]) + n * np.array([.079, .094, .098])
    if hairline(c[None].astype(F))[0] > .004:
        if all(np.linalg.norm(c - o[0]) > .0105 for o in _curls):
            _curls.append((c + n * _rs.uniform(.004, .022) * (.6 + .4 * max(n[1], 0)), _rs.uniform(.0105, .0155), n, _rs.uniform(0, 6.28)))
    if _rs.rand() < .0005:
        break


def hair_curly(p):
    d = smax(scalp(p) - .016, -hairline(p) * .75, .006)
    for c, r, n, phase in _curls:
        near = np.abs(p - c.astype(F)).max(-1) < .036
        if not near.any():
            continue
        s = p[near] - c.astype(F)
        t = np.cross(n, [0, 1, .3]); t /= np.linalg.norm(t) + 1e-6; b = np.cross(n, t)
        u, w, h = s @ t.astype(F), s @ b.astype(F), s @ n.astype(F)
        ang = np.arctan2(w, u)
        coil = length(s) - r - .0026 * np.sin(ang * 3 + h * 520 + phase) - .0010 * np.sin(ang * 11 + h * 300)
        d[near] = smin(d[near], coil, .0045)
    q = sym(p)
    d = smax(d, -np.maximum(ellipsoid(q, (0, 1.612, .088), (.0600, .090, .080)), -p[..., 2]), .006)
    d = smax(d, np.minimum(1.645 - p[..., 1], p[..., 2] + .024), .006)
    return np.maximum(d, -(head(p) + .004))


def brows(p):
    q = sym(p)
    d = path(q, [(.0140, 1.6550, .0880), (.0270, 1.6590, .0858), (.0390, 1.6580, .0782), (.0480, 1.6525, .0690)], [.0029, .0033, .0029, .0015], .003, (1.0, 1.0))
    d = d + .0011 * np.abs(np.sin(q[..., 0] * 900 - p[..., 1] * 700)) - .0004
    return smax(d, head(p) - .0028, .001)


# ---------------------------------------------------------------- meshing
def surface(f, lo, hi, h, refine=3):
    lo, hi = np.array(lo, float), np.array(hi, float)
    n = np.ceil((hi - lo) / h).astype(int) + 1
    ax = [lo[i] + np.arange(n[i]) * h for i in range(3)]
    vals = np.empty(n, F)
    for s in range(0, n[0], 12):                                   # in slabs, to stay light on memory
        g = np.stack(np.meshgrid(ax[0][s:s + 12], ax[1], ax[2], indexing='ij'), -1).astype(F)
        sh = g.shape[:3]
        vals[s:s + 12] = f(g.reshape(-1, 3)).reshape(sh)
    inside = vals < 0
    corners = [(i, j, k) for i in (0, 1) for j in (0, 1) for k in (0, 1)]
    cell = [inside[i:n[0] - 1 + i, j:n[1] - 1 + j, k:n[2] - 1 + k] for i, j, k in corners]
    cnt = sum(c.astype(np.int8) for c in cell)
    active = (cnt > 0) & (cnt < 8)
    idx = np.full(active.shape, -1, int); cells = np.argwhere(active); idx[active] = np.arange(len(cells))
    acc, num = np.zeros((len(cells), 3)), np.zeros(len(cells))
    cv = {c: vals[cells[:, 0] + c[0], cells[:, 1] + c[1], cells[:, 2] + c[2]] for c in corners}
    for a in corners:
        for axis in range(3):
            if a[axis]:
                continue
            b = list(a); b[axis] = 1; b = tuple(b)
            va, vb = cv[a], cv[b]
            cross = (va < 0) != (vb < 0)
            t = np.where(cross, va / np.where(cross, va - vb, 1), 0)
            pt = np.array(a, float)[None].repeat(len(cells), 0); pt[:, axis] += t
            acc[cross] += pt[cross]; num[cross] += 1
    pos = lo + (cells + acc / num[:, None]) * h
    tris = []
    for axis in range(3):
        sl0 = [slice(None)] * 3; sl1 = [slice(None)] * 3
        sl0[axis] = slice(0, -1); sl1[axis] = slice(1, None)
        a, b = inside[tuple(sl0)], inside[tuple(sl1)]
        u, w = (axis + 1) % 3, (axis + 2) % 3
        e = np.argwhere(a != b)
        e = e[(e[:, u] > 0) & (e[:, w] > 0) & (e[:, u] < n[u] - 1) & (e[:, w] < n[w] - 1)]
        flip = a[e[:, 0], e[:, 1], e[:, 2]]

        def at(du, dw):
            c = e.copy(); c[:, u] -= du; c[:, w] -= dw
            return idx[c[:, 0], c[:, 1], c[:, 2]]
        q = np.stack([at(1, 1), at(0, 1), at(0, 0), at(1, 0)], 1)
        q[~flip] = q[~flip][:, ::-1]
        ok = (q >= 0).all(1); q = q[ok]
        d1 = np.linalg.norm(pos[q[:, 0]] - pos[q[:, 2]], axis=1); d2 = np.linalg.norm(pos[q[:, 1]] - pos[q[:, 3]], axis=1)
        first = d1 <= d2
        tris += [q[first][:, [0, 1, 2]], q[first][:, [0, 2, 3]], q[~first][:, [0, 1, 3]], q[~first][:, [1, 2, 3]]]
    tris = np.concatenate(tris)
    for _ in range(refine):
        nrm, val = gradient(f, pos, h * .35)
        pos = pos - nrm * np.clip(val, -h * .5, h * .5)[:, None] * .8
    nrm, _ = gradient(f, pos, h * .55)
    return pos, nrm, tris


def gradient(f, pos, e):
    p = pos.astype(F)
    g = np.stack([f(p + d) - f(p - d) for d in (np.eye(3) * e).astype(F)], 1).astype(float)
    val = f(p).astype(float)
    ln = np.linalg.norm(g, axis=1, keepdims=True)
    slope = np.maximum(ln[:, 0] / (2 * e), .35)
    return g / np.maximum(ln, 1e-9), val / slope


def drop(pos, nrm, tris, keep):
    """Remove the triangles no one sees, such as skin under a shirt."""
    tris = tris[keep[tris].any(1)]
    used = np.unique(tris); m = np.full(len(pos), -1); m[used] = np.arange(len(used))
    return pos[used], nrm[used], m[tris]


def occlusion(scene, pos, nrm):
    ao = np.zeros(len(pos)); w = 1.0
    for h in (.012, .030, .065, .130):
        d = scene((pos + nrm * h).astype(F))
        ao += w * np.clip((h - d) / h, 0, 1); w *= .72
    ao = np.clip(1 - ao * .36, .30, 1)
    ground = np.clip(.72 + pos[:, 1] * 1.6, .72, 1)
    return ao * ground


def scene_for(*fs):
    def f(p):
        out = fs[0](p)
        for g in fs[1:]:
            out = np.minimum(out, g(p))
        return out
    return f


def skin_color(pos, nrm):
    q = np.abs(pos * [1, 0, 0]) + pos * [0, 1, 1]
    c = np.ones((len(pos), 3))

    def tint(center, radius, color, amount):
        w = np.exp(-(((q - center) / radius) ** 2).sum(1)) * amount
        c[:] = c * (1 - w[:, None]) + c * np.array(color) * w[:, None]
    tint([.046, 1.596, .062], [.022, .017, .05], [1.02, .84, .80], .75)      # cheeks
    tint([0, 1.598, .106], [.013, .011, .02], [1.02, .85, .81], .75)         # nose
    tint([.077, 1.622, -.01], [.014, .035, .03], [1.03, .83, .78], .8)       # ears
    tint([.032, 1.622, .08], [.017, .006, .02], [.90, .82, .82], .55)        # under eyes
    tint([.032, 1.6445, .08], [.018, .005, .02], [.90, .80, .77], .5)        # lids
    tint([.261, .77, .04], [.02, .06, .05], [1.02, .88, .84], .55)           # fingers
    # lips follow the sculpted shape
    p = pos.astype(F); s = sym(p)
    up = np.minimum(cone(s, (.0035, 1.5700, .0880), (.0150, 1.5683, .0838), .0045, .0040), cone(s, (.0150, 1.5686, .0832), (.0228, 1.5676, .0768), .0040, .0026))
    low = np.minimum(cone(s, (0, 1.5605, .0870), (.0120, 1.5615, .0838), .0056, .0050), cone(s, (.0120, 1.5618, .0834), (.0220, 1.5660, .0772), .0050, .0028))
    w = step(.0024, .0002, np.minimum(up, low)) * (pos[:, 2] > .06)
    c = c * (1 - w[:, None]) + c * np.array([.90, .66, .65]) * w[:, None]
    line = np.minimum(cone(s, (0, 1.5660, .0905), (.0130, 1.5660, .0865), .0012, .0012), cone(s, (.0130, 1.5661, .0862), (.0230, 1.5673, .0798), .0012, .0008))
    w = step(.0022, .0, line) * .6
    c *= 1 - w[:, None] * np.array([.45, .6, .6])
    # lash line
    lash = np.minimum(cone(s, (.0180, 1.6366, .0800), (.0315, 1.6394, .0832), .0007, .0011), cone(s, (.0315, 1.6394, .0832), (.0466, 1.6352, .0735), .0011, .0007))
    w = step(.0026, .0004, lash) * .86
    c *= 1 - w[:, None] * np.array([.82, .84, .84])
    c *= (1 + .025 * noise((pos * 60).astype(F)) + .018 * noise((pos * 210).astype(F)))[:, None]
    return c


def grain(pos, amount, scale, stretch=(1, 1, 1)):
    n = noise((pos * np.array(stretch) * scale).astype(F))
    return np.repeat((1 + amount * n)[:, None], 3, 1)


# ---------------------------------------------------------------- build
def build():
    parts = {}
    worn = scene_for(skin, tee, pants, shoe, sole)

    def add(name, f, lo, hi, h, color, scene=worn, keep=None):
        pos, nrm, tris = surface(f, lo, hi, h)
        if keep is not None:
            pos, nrm, tris = drop(pos, nrm, tris, keep(pos))
        col = np.clip(color(pos, nrm) * occlusion(scene, pos, nrm)[:, None], 0, 1.25)
        parts[name] = (pos, nrm, tris, col)
        print(f'{name:10s} {len(pos):6d} points {len(tris):6d} triangles', flush=True)

    quality = float(sys.argv[1]) if len(sys.argv) > 1 else 1.0
    q = quality
    face = lambda p: smin(head(p), smin(neck(p), torso(p), .030), .022)
    add('head', face, (-.115, 1.38, -.125), (.115, 1.77, .125), .0037 * q, skin_color, scene_for(skin, tee),
        lambda p: (collar_cut(p.astype(F)) > -.060) | (p[:, 1] > 1.50))
    cloth = lambda amt, sc, st=(1, 1, 1): (lambda p, n: grain(p, amt, sc, st))
    add('arms', arm, (-.34, .68, -.11), (.34, 1.46, .14), .0068 * q, skin_color, scene_for(skin, pants), lambda p: p[:, 1] < 1.27)
    add('wrists', arm, (-.34, .68, -.08), (.34, .92, .14), .0068 * q, skin_color, scene_for(skin, pants, long_tee), lambda p: p[:, 1] < .91)
    add('legs', leg, (-.19, .06, -.13), (.19, .66, .12), .0085 * q, skin_color, scene_for(skin, shorts, shoe))
    add('tee', tee, (-.32, .85, -.19), (.32, 1.56, .19), .0108 * q, cloth(.06, 38))
    add('longTee', long_tee, (-.36, .84, -.19), (.36, 1.56, .19), .0108 * q, cloth(.06, 38), scene_for(skin, long_tee, pants))
    add('jacket', jacket, (-.39, .79, -.22), (.39, 1.57, .22), .0118 * q, cloth(.07, 30), scene_for(skin, jacket, long_tee, pants))
    add('pants', pants, (-.22, .03, -.18), (.22, 1.06, .17), .0118 * q, cloth(.07, 34))
    add('shorts', shorts, (-.24, .52, -.18), (.24, 1.06, .17), .0118 * q, cloth(.07, 34), scene_for(skin, shorts, tee))
    add('shoes', shoe, (-.18, .01, -.12), (.18, .13, .20), .0062 * q, cloth(.03, 60))
    add('soles', sole, (-.19, -.01, -.13), (.19, .05, .21), .0080 * q, cloth(.02, 60))

    def strands(p, n):
        s = strand_field(p.astype(F), 34)
        return np.repeat((.72 + .42 * s + .10 * noise((p * 90).astype(F)))[:, None], 3, 1)
    hs = scene_for(skin)
    add('hairShort', hair_short, (-.115, 1.55, -.135), (.115, 1.80, .13), .0045 * q, strands, scene_for(skin, hair_short))
    add('hairLong', hair_long, (-.16, 1.29, -.17), (.16, 1.80, .13), .0060 * q, strands, scene_for(skin, hair_long))
    add('hairCurly', hair_curly, (-.14, 1.55, -.15), (.14, 1.82, .13), .0050 * q, strands, scene_for(skin, hair_curly))
    add('brows', brows, (-.06, 1.64, .05), (.06, 1.67, .10), .0016, lambda p, n: np.ones((len(p), 3)) * .9, hs)
    return parts


def pack(parts):
    blob, meta = bytearray(), {}
    for name, (pos, nrm, tris, col) in parts.items():
        scene = pos * SCALE + [0, FLOOR, 0]
        pts = np.round(scene * 16000).astype('<i2')
        nn = np.round(np.clip(nrm, -1, 1) * 127).astype('i1')
        cc = np.round(np.clip(col / 1.25, 0, 1) * 255).astype('u1')
        wide = len(pos) > 65535
        item = {'n': len(pos), 't': int(tris.size), 'wide': wide}
        for key, arr in (('p', pts), ('v', nn), ('c', cc), ('i', tris.astype('<u4' if wide else '<u2'))):
            while len(blob) % 4:
                blob.append(0)
            item[key] = len(blob); blob += arr.tobytes()
        meta[name] = item
    eye = [EYE[0] * SCALE, EYE[1] * SCALE + FLOOR, EYE[2] * SCALE]
    text = ('// Generated by scripts/avatar/bake_avatar.py. Do not edit by hand.\n'
            f'export const avatarParts = {json.dumps(meta, separators=(",", ":"))};\n'
            f'export const eyeCenter = {json.dumps([round(x, 5) for x in eye])};\nexport const eyeRadius = {.0137 * SCALE:.5f};\n'
            f"export const floorY = {FLOOR};\nexport const avatarData = '{base64.b64encode(bytes(blob)).decode()}';\n")
    OUT.write_text(text, encoding='utf-8', newline='\n')
    print(f'{len(blob) / 1e6:.2f} MB data, {sum(m["n"] for m in meta.values())} points', OUT.name)


if __name__ == '__main__':
    pack(build())
