"""A song camera from marked points (M18): least squares over where named points of the field stage appear in a
film frame. Prints the key (target, yaw, pitch, range, lens, bank) for HanaSakebaCamera.cs and each point's
residual, which also shows where M14's stage differs from the film's.

    uv run --no-project --with numpy --with scipy python -I tools/movie/solve.py marks.json
marks.json: {"size": [960, 540], "depth": 12, "frames": {"650.965": {"emblem": [480, 120], ...}}, "guess": [...]}
"depth" is how far in front of the camera the key's target sits (a member, say); "guess" an optional starting key.
"""
import json
import sys

import numpy as np
from scipy.optimize import least_squares

sys.path.insert(0, __file__.rsplit("/", 1)[0])
import wire  # noqa: E402

POINTS = {
    "emblem": (0, 10.15, 1.04),
    "arch": (0, 8.95, 0.79),
    "hemL": (-7.55, 6.1, 0.95), "hemR": (7.55, 6.1, 0.95),
    "panelTL": (-7.25, 8.5, -0.41), "panelTR": (7.25, 8.5, -0.41),
    "panelBL": (-7.25, 0, -0.41), "panelBR": (7.25, 0, -0.41),
    "panelL": (-7.25, 4, -0.41), "panelR": (7.25, 4, -0.41),
    "logo": (0, 4.05, -0.32),
    "deck": (0, 0, 6.6), "deckL": (-17, 0, 6.6), "deckR": (17, 0, 6.6),
    "pad": (0, 0, 16), "padC": (0, 0, 13.6), "padL": (-11.6, 0, 13.9), "padR": (11.6, 0, 13.9),
    "landL": (-4.89, 3.24, -6.9), "landR": (4.89, 3.24, -6.9), "fan": (0, 7.51, -7.8),
}
for s, side in ((-1, "L"), (1, "R")):
    for i, u in enumerate((9.72, 14.47)):
        POINTS[f"niche{i}{side}top"] = (s * u, 5.25, 0.85)
        POINTS[f"niche{i}{side}foot"] = (s * u, 0.1, 0.87)
    for i in range(3):
        POINTS[f"pillar{i}{side}top"] = (s * (7.5 + 4.6 * i), 7.05 if i == 0 else 5.9, 0.96)
        POINTS[f"pillar{i}{side}foot"] = (s * (7.5 + 4.6 * i), 0, 0.96)
    POINTS[f"wing{side}"] = (s * 17, 5.8, 0.79)
for i in range(8):
    POINTS[f"window{i}"] = ((i - 3.5) * 1.76, 4.59, -7.93)


def camera(p):
    """Eye, yaw, pitch, bank, lens → the key's camera with a nominal range of 1 (target in front)."""
    ex, ey, ez, yaw, pitch, bank, lens = p
    rot = wire.rotation(pitch, yaw, bank)
    target = np.array([ex, ey, ez]) + rot @ np.array([0, 0, 1.0])
    return np.array([*target, yaw, pitch, 1.0, lens, bank])


def fit(marks, size, guess=None, fix=None):
    """fix: {"ey": height} pins the eye's height (a spectator's eyes over the field, say)."""
    w, h = size
    fix = fix or {}
    names = [n for n in marks if n in POINTS]
    world = np.array([POINTS[n] for n in names], float)
    seen = np.array([marks[n] for n in names], float)
    if guess is None:
        guess = [0, 4, 30, 180, 3, 0, 30]

    def res(p):
        if not 5 < p[6] < 90:
            return np.full(seen.size + ("ey" in fix), 1e3)
        q = wire.project(camera(p), world, w, h)
        q = np.nan_to_num(q, nan=1e4)
        extra = [100 * (p[1] - fix["ey"])] if "ey" in fix else []
        return np.r_[(q - seen).ravel(), extra]

    best = None
    for yaw in (guess[3], guess[3] + 25, guess[3] - 25):
        g = list(guess)
        g[3] = yaw
        r = least_squares(res, g, loss="soft_l1", f_scale=8)
        if best is None or r.cost < best.cost:
            best = r
    return best, names, seen, world


def key(p, depth):
    ex, ey, ez, yaw, pitch, bank, lens = p
    rot = wire.rotation(pitch, yaw, bank)
    target = np.array([ex, ey, ez]) + rot @ np.array([0, 0, depth])
    return target, yaw, pitch, depth, lens, bank


if __name__ == "__main__":
    spec = json.load(open(sys.argv[1]))
    size = spec.get("size", [960, 540])
    for t, marks in spec["frames"].items():
        guess = spec.get("guess")
        r, names, seen, world = fit(marks, size, guess, spec.get("fix"))
        target, yaw, pitch, depth, lens, bank = key(r.x, spec.get("depth", 10))
        eye = r.x[:3]
        print(f"{t}: eye ({eye[0]:.2f}, {eye[1]:.2f}, {eye[2]:.2f})  key K({t}, {target[0]:.2f}f, {target[1]:.2f}f, "
              f"{target[2]:.2f}f, {yaw:.1f}f, {pitch:.1f}f, {depth:.2f}f, {lens:.1f}f, {bank:.1f}f)")
        q = wire.project(camera(r.x), world, *size)
        for n, a, b in zip(names, seen, q):
            print(f"   {n:14s} seen {a[0]:6.0f} {a[1]:6.0f}  fit {b[0]:7.1f} {b[1]:7.1f}  off {b[0] - a[0]:6.1f} {b[1] - a[1]:6.1f}")
