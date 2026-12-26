"""The 43 shots. Initial 3D formations, then a one-to-one assignment of
visible people to projected members. These poses seed a joint camera and body fit.
An absent member is out of shot. The cutaway to the audience has no dancers.
"""

import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.spatial.transform import Rotation
from scipy.optimize import linear_sum_assignment
from paths import work

# Cast codes Kaho, Sayaka, Rurino, Ginko, Kosuzu, Hime, Izumi and Ceras.
cast = "KSRGZHIC"
ratio = np.array([0.87438, 0.89960, 0.85069, 0.92558, 0.85637, 0.92731, 0.97941, 0.87007]) / 0.87438
cam = np.loadtxt(work / "camera.txt")[:2772]
eye = cam[:, 2:5]
angles = cam[:, [6, 5, 7]]
rot = Rotation.from_euler("YXZ", angles, degrees=True).as_matrix()
foc = 216 / np.tan(np.deg2rad(cam[:, 8]) * 0.5)
bounds = [
    0,
    80,
    133,
    189,
    230,
    269,
    310,
    358,
    398,
    439,
    473,
    505,
    533,
    571,
    615,
    706,
    751,
    795,
    885,
    1067,
    1150,
    1238,
    1328,
    1369,
    1457,
    1496,
    1537,
    1615,
    1686,
    1742,
    1802,
    2011,
    2063,
    2111,
    2173,
    2281,
    2304,
    2378,
    2412,
    2455,
    2527,
    2584,
    2622,
    2772,
]
N = len(cam)
root = np.zeros((N, 8, 3))
active = np.ones((N, 8))


# Local x,z,yaw. The camera orbits the set, and the positions are in stage meters.
def rot2(x, z, yaw):
    c = np.cos(np.deg2rad(yaw))
    s = np.sin(np.deg2rad(yaw))
    return x * c + z * s, z * c - x * s


def tr(p, yaw):
    x, z, a = p
    return *rot2(x, z, yaw), a + yaw


def block(shot, poses, yaw=0):
    lo, hi = bounds[shot : shot + 2]
    for name in cast:
        j = cast.index(name)
        if name not in poses:
            root[lo:hi, j] = [0, 3, 180]
            active[lo:hi, j] = 0
            continue
        p = poses[name]
        if type(p[0]) not in (tuple, list):
            root[lo:hi, j] = tr(p, yaw)
        else:
            x = np.array([k[0] for k in p])
            vals = np.array([tr(k[1:], yaw) for k in p])
            root[lo:hi, j] = PchipInterpolator(x, vals)(np.clip(np.arange(lo, hi), x[0], x[-1]))


def circle(order, r=1.55, start=0, inside=True):
    return {
        m: (r * np.sin(np.deg2rad(a)), r * np.cos(np.deg2rad(a)), a + (180 if inside else 0))
        for m, a in zip(order, start + np.arange(8) * 45)
    }


def line(order, xz, yaw=180):
    return {c: (*v, yaw) if len(v) == 2 else v for c, v in zip(order, xz)}


def mix(a, b, u, v):
    return {k: [(u, *p), (v, *b[k][:2], p[2] + (b[k][2] - p[2] + 180) % 360 - 180)] for k, p in a.items()}


# Opening overhead: the orange bob is down and left of center.
ring = circle("GHCRKSIZ", 1.07, 21)
block(0, ring)
block(1, circle("GHCRKSIZ", 1.16, 21))
block(2, {"K": (0.23, -0.38, 162)})
# Audience cutaway
for q in [3, 4, 5]:
    block(q, {})
opening = line(
    "IZSKGRHC",
    [
        (-2.18, 0),
        (-1.6, 1.28),
        (-1.03, -0.65),
        (0, -1.17),
        (0.49, 1.51),
        (1.05, -0.65),
        (1.61, 1.18),
        (2.19, 0.03),
    ],
)
block(6, mix(circle("GHCRKSIZ", 1.03, 21), opening, 310, 361))
block(7, opening)
block(
    8,
    {
        "S": [
            (398, -0.13, -1.64, -1),
            (413, 0.08, -1.62, 37),
            (427, 0.16, -1.68, 132),
            (438, 0.34, -1.67, 164),
        ],
        "Z": (-1.19, 0.32, 172),
    },
    7,
)
block(9, {"R": (-0.25, -1.75, 137), "H": (1.04, -0.48, 167)}, -16)
block(
    10,
    line(
        "KSRGCZH",
        [(-2.21, 1), (-0.57, 1.51), (-0.68, -0.54), (1.36, 1.1), (0.59, -1.96), (2.73, 0.18), (2.46, 1.7)],
    ),
    -38,
)
block(
    11,
    line(
        "ZISKGHR",
        [(-1.79, 0.33), (-0.52, -2.03), (0.44, 0.17), (1.29, 0.58), (1.77, 1.94), (2.31, 1.26), (2.6, -0.42)],
    ),
    35,
)
block(12, opening)
block(13, {"R": (0.13, -1.29, 164)})
block(14, opening)
block(15, line("RKS", [(-1.15, -0.51, 25), (0, 0.09, 0), (1.17, -0.45, -25)]), -5)
block(16, {"S": (0.11, -2.64, 162)})
block(17, opening)
# The outer singers step in at the beginning, then hold their marks
# throughout the moving trio close-up.
block(
    18,
    {
        **line("IZGHC", [(-3.12, 0.26), (-2.47, 1.74), (0.97, 2.79), (2.45, 1.66), (3.17, 0.17)]),
        **mix(
            line("SKR", [(-1.46, 0.20), (0, -0.32), (1.49, 0.19)]),
            line("SKR", [(-0.65, -1.30), (0, -1.36), (0.65, -1.30)]),
            891,
            946,
        ),
    },
)
block(
    19,
    {
        "H": [
            (1067, 0, 0, 257),
            (1080, 0, 0, 214),
            (1105, 0, 0, 164),
            (1128, 0, 0, 98),
            (1149, 0, 0, 74),
        ],
        "R": (0.66, 1.49, 127),
        "K": (-1, 1.52, 180),
        "S": (1.45, 1.6, 154),
        "Z": (1.65, 2.24, 180),
        "I": (0.03, 2.45, 180),
        "G": (-1.86, 2.04, 147),
        "C": (1.79, 2.43, 133),
    },
)
block(
    20,
    line(
        "ZSGKHRIC",
        [
            (-2.2, -0.65),
            (-1.09, -0.7),
            (0.01, -1.12),
            (0.61, 0.26),
            (1.32, -1.45),
            (2.47, -0.63),
            (2, 1.29),
            (-2, 1.32),
        ],
    ),
)
block(21, {"Z": (-0.21, -2.27, 120), "S": (0.24, -2.16, 228)}, 8)
block(
    22,
    line(
        "HZSGKR",
        [
            (-1.3, -0.51, 135),
            (-0.69, 0.04, 238),
            (0.28, 0.01, 122),
            (0.96, 0.29, 170),
            (1.61, 0.86, 126),
            (1.29, -0.66, 148),
        ],
    ),
)
block(
    23,
    line(
        "ZSGKHIRC",
        [
            (-1.74, -1.37, 145),
            (-0.85, 0.23, 143),
            (0, -1.54, 180),
            (0.52, 0.76, 239),
            (1.64, -1.55, 190),
            (2.82, 1.5),
            (-2.81, 1.42),
            (-0.8, 1.77),
        ],
    ),
)
block(24, {"I": (-0.08, -2.11, 166), "C": (-0.65, -1, 14)}, -7)
block(25, {"C": (-0.02, -2.02, 209), "I": (0.85, -1.09, 12)}, 5)


# handoff along an arc
def arc(chars, frames, radius, off=0):
    out = {}
    for c, n in zip(chars, frames):
        a = cam[n, 6]
        x, z = rot2(off, -radius, a)
        out[c] = (x, z, a + 180)
    return out


# The view sweeps from Hime through Ginko to Kosuzu. The camera runs
# inside the formation here; placing the members between it and the center
# reverses the apparent travel and forces the fit to drag them sideways.
block(26, arc("HGZ", [1547, 1584, 1618], -1.48))
outside = circle("GZISKRCH", 2.87, 0, True)
block(27, outside)
block(28, mix(outside, circle("GZISKRCH", 1.4, 0), 1686, 1741))
block(29, line("SKR", [(-0.67, -0.98), (0, -1.17), (0.67, -0.98)]))
# Gold: tight huddle to large circle as the camera moves around the stage.
goldorder = "RKSGZICH"
out = circle(goldorder, 2.47, 32, False)
block(30, mix(circle(goldorder, 1.01, 32), out, 1835, 1916))
block(
    31,
    line(
        "IGZSKHCR",
        [
            (-3.09, 0.34),
            (-2.22, -1.4),
            (-1.18, -0.93),
            (-0.7, 1.45),
            (0.31, -0.19),
            (1.42, -0.9),
            (2.64, -1.55),
            (3.07, 0.85),
        ],
    ),
)
block(32, line("SKR", [(-1.11, 0.19, 0), (0, 1.01, 0), (1.09, 0.15, 0)]))
block(33, line("RKS", [(-1.51, -1, 157), (0, -0.88, 180), (1.48, -1.1, 206)]))
block(
    34,
    {
        **arc("IZGHC", [2177, 2200, 2220, 2244, 2270], 2.04),
        **line("RSK", [(-0.68, 1.14), (0.93, 1.27), (0.12, 2.2)]),
    },
)
block(
    35,
    line(
        "CGZKSHRI",
        [
            (-2.73, 0.42),
            (-1.85, -0.73),
            (-0.92, 0.24),
            (0.14, -1.14),
            (1.54, -1.32),
            (2.37, 0.33),
            (-0.53, 1.83),
            (1.22, 1.81),
        ],
    ),
)
block(
    36,
    {
        **arc("RKS", [2306, 2332, 2368], 1.92),
        **line("CZGHI", [(-2.16, -0.32), (-1.28, 1.43), (0.16, 2), (1.83, 1.16), (2.13, -0.26)]),
    },
)
finalring = circle("GZISKRCH", 1.43, 5, True)
block(37, finalring)
block(38, finalring)
block(39, mix(circle("KRCHGZIS", 2.17, 0), circle("KRCHGZIS", 1.39, 0), 2455, 2526))
block(40, circle("KRCHGZIS", 1.14, 0))
block(41, {"K": (0.03, -2.12, 184)})
block(42, mix(circle("GZISKRCH", 1.37, 0, False), circle("GZISKRCH", 2.04, 0, False), 2622, 2680))


def project(point):
    p = (point - eye[:, None, :]) @ rot
    return (
        p[:, :, :2] * np.array([1, -1]) * foc[:, None, None] / p[:, :, 2:3] + np.array([384, 216]),
        p[:, :, 2],
    )


def position(y):
    p = root.copy()
    p[:, :, 2] = p[:, :, 1]
    p[:, :, 1] = ratio * y
    return p


def observe():
    pred, depth = project(position(1.33))
    scale = foc[:, None] * ratio / np.maximum(0.1, depth)
    obs = np.zeros((N, 8, 17, 3))
    cost = np.full((N, 8), 10.0)
    for n in range(N):
        if n < 310 or 2378 <= n < 2455 or 2527 <= n < 2584:
            continue
        with np.load(work / "poses" / f"{n:04}.npz") as data:
            b = data["b"]
            k = data["k"]
        valid = (b[:, 4] > 0.23) & (b[:, 3] - b[:, 1] > 36)
        if n > 1685:
            valid &= b[:, 3] > 183
        if n > 2689:
            valid &= b[:, 2] - b[:, 0] < 140
        b = b[valid]
        k = k[valid]
        if len(b) == 0:
            continue
        # Head estimated from shoulders for profiles facing away from the camera.
        eyes = k[:, 0, :2]
        others = (k[:, 5, :2] + k[:, 6, :2]) / 2
        h = b[:, 3] - b[:, 1]
        top = np.stack([(b[:, 0] + b[:, 2]) * 0.5, b[:, 1] + 0.126 * h], -1)
        eyes = np.where(
            k[:, 0, 2:] > 0.45,
            eyes,
            np.where(
                np.min(k[:, 5:7, 2], 1)[:, None] > 0.35,
                others - np.stack((np.zeros(len(k)), 0.095 * h), 1),
                top,
            ),
        )
        err = (pred[n, :, None] - eyes) / (scale[n, :, None, None] + 30)
        d = np.linalg.norm(err * [1, 0.59], axis=-1)
        expected = np.clip(pred[n, :, 1] + scale[n] * 1.32, 0, 431) - np.clip(
            pred[n, :, 1] - scale[n] * 0.22, 0, 431
        )
        d += 0.26 * abs(expected[:, None] - h) / (scale[n, :, None] + 30) + 0.16 * (1 - b[:, 4])
        if n not in bounds:
            prev = obs[n - 1]
            dist = np.linalg.norm(k[None, :, :, :2] - prev[:, None, :, :2], axis=-1)
            wt = prev[:, None, :, 2] * k[None, :, :, 2]
            delta = (dist * wt).sum(-1) / (wt.sum(-1) + 0.01) / (scale[n, :, None] + 30)
            d += np.where(wt.sum(-1) > 1, np.minimum(0.29, delta * 0.76), 0)
        d[(active[n] == 0) | (depth[n] <= 0.2)] = 100
        i, j = linear_sum_assignment(d)
        for u, v in zip(i, j):
            if d[u, v] < 0.93:
                obs[n, u] = k[v]
                cost[n, u] = d[u, v]
    return obs, cost
