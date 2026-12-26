"""The field stage's outline over a movie frame, through a song's camera (M18).

Reads the takes from Assets/Campus/Scripts/HanaSakebaCamera.cs (its K(...) keys), samples them as Unity does
(MovieTakes.Take: Hermite curves with the harmonic-mean tangents) and projects the main edges of M14's stage
(StageScenery.cs's dimensions) as Unity's camera would, so a key can be checked against the film without a Unity run.
The film's frames are private and stay in Local/; this draws on whatever image it's given.

    uv run --no-project --with numpy --with opencv-python-headless python -I tools/movie/wire.py \
        frame.jpg 700.123 out.jpg
"""
import math
import re
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
CAMERA = ROOT / "Assets/Campus/Scripts/HanaSakebaCamera.cs"


def takes(path=CAMERA):
    """The takes as lists of keys (t, x, y, z, yaw, pitch, range, lens, bank)."""
    text = path.read_text(encoding="utf-8")
    out = []
    for take in re.findall(r"new Take\((.*?\))\),\n", text, re.S):
        keys = []
        for k in re.findall(r"K\(([^)]*)\)", take):
            v = [float(a.strip().rstrip("f")) for a in k.split(",")]
            v += [0.0] * (9 - len(v))
            keys.append(v)
        out.append(keys)
    return out


def frame_time(s):
    """MovieTakes.MovieSeconds(Frame(s)): a key's time is its film frame's."""
    k = round(s * 24000 / 1001)
    return round(k * 1001 / 24 - 0.04) / 1000


def sample(all_takes, t):
    """The camera (target, yaw, pitch, range, lens, bank) at film time t."""
    starts = [frame_time(k[0][0]) for k in all_takes]
    i = 0
    while i + 1 < len(all_takes) and t >= starts[i + 1]:
        i += 1
    keys = all_takes[i]
    times = [frame_time(k[0]) for k in keys]
    vals = np.array([k[1:9] for k in keys])
    if len(keys) == 1 or t <= times[0]:
        return vals[0]
    if t >= times[-1]:
        return vals[-1]
    n = len(keys)

    def slope(j):
        return (vals[j + 1] - vals[j]) / (times[j + 1] - times[j])

    tang = []
    for j in range(n):
        a, b = slope(max(0, min(j - 1, n - 2))), slope(max(0, min(j, n - 2)))
        s = np.where(a * b <= 0, 0, 2 * a * b / np.where(a + b == 0, 1, a + b))
        tang.append(s)
    j = max(m for m in range(n - 1) if times[m] <= t)
    h = times[j + 1] - times[j]
    u = (t - times[j]) / h
    h00, h10, h01, h11 = 2 * u**3 - 3 * u**2 + 1, u**3 - 2 * u**2 + u, -2 * u**3 + 3 * u**2, u**3 - u**2
    return h00 * vals[j] + h10 * h * tang[j] + h01 * vals[j + 1] + h11 * h * tang[j + 1]


def rotation(pitch, yaw, roll):
    """Unity's Quaternion.Euler(pitch, yaw, roll) as a matrix (Ry Rx Rz, left-handed)."""
    p, y, r = (math.radians(a) for a in (pitch, yaw, roll))
    rx = np.array([[1, 0, 0], [0, math.cos(p), -math.sin(p)], [0, math.sin(p), math.cos(p)]])
    ry = np.array([[math.cos(y), 0, math.sin(y)], [0, 1, 0], [-math.sin(y), 0, math.cos(y)]])
    rz = np.array([[math.cos(r), -math.sin(r), 0], [math.sin(r), math.cos(r), 0], [0, 0, 1]])
    return ry @ rx @ rz


def project(cam, points, w, h):
    """Stage-space points to pixels (NaN behind the camera)."""
    x, y, z, yaw, pitch, rng, lens, bank = cam
    rot = rotation(pitch, yaw, bank)
    eye = np.array([x, y, z]) + rot @ np.array([0, 0, -rng])
    q = (np.asarray(points, float) - eye) @ rot  # into camera space (rows: R^T p)
    f = 0.5 * h / math.tan(math.radians(lens) / 2)
    with np.errstate(divide="ignore", invalid="ignore"):
        px = w / 2 + f * q[:, 0] / q[:, 2]
        py = h / 2 - f * q[:, 1] / q[:, 2]
    px[q[:, 2] <= 0.05] = np.nan
    return np.stack([px, py], 1)


def polyline(pts):
    return [np.array(pts, float)]


def stage_lines():
    """The main edges of StageScenery (stage space: the deck's top at y 0, the field at -1.26)."""
    H = 1.26
    lines = []
    add = lambda *p: lines.append(np.array(p, float))
    # main deck: top outline and the front's foot
    add((-17, 0, -0.6), (-17, 0, 6.6), (17, 0, 6.6), (17, 0, -0.6))
    add((-17, -H, 6.6), (17, -H, 6.6))
    # runways and their round ends
    for x, end in ((0, 13.6), (-11.6, 11.5), (11.6, 11.5)):
        add((x - 1.55, 0, 6.6), (x - 1.55, 0, end - 1.85))
        add((x + 1.55, 0, 6.6), (x + 1.55, 0, end - 1.85))
        circle = [(x + 2.4 * math.cos(a), 0, end + 2.4 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 49)]
        lines.append(np.array(circle))
        lines.append(np.array([(p[0], -H, p[2]) for p in circle]))
    # floral panel (behind the curtain line)
    add((-7.25, 0, -0.41), (-7.25, 8.5, -0.41), (7.25, 8.5, -0.41), (7.25, 0, -0.41), (-7.25, 0, -0.41))
    lines.append(np.array([(1.68 * math.cos(a), 4.05 + 1.68 * math.sin(a), -0.32) for a in np.linspace(0, 2 * math.pi, 33)]))
    for s in (-1, 1):
        # wing wall and its scalloped top
        add((s * 7, 0, 0.79), (s * 17, 0, 0.79), (s * 17, 5.8, 0.79))
        rim = [(s * (7 + t * 10), 5.8 + 1.2 * (1 - t) + 0.24 * math.sin(t * 4 * math.pi), 0.85) for t in np.linspace(0, 1, 25)]
        lines.append(np.array(rim))
        # pillars
        for i in range(3):
            u = s * (7.5 + i * 4.6)
            hgt = 7.05 if i == 0 else 5.9
            add((u - 0.39, 0, 1.2), (u - 0.39, hgt, 1.2), (u + 0.39, hgt, 1.2), (u + 0.39, 0, 1.2))
        # niches
        for i in range(2):
            u = s * (9.72 + 4.75 * i)
            add((u - 1.15, 0.1, 0.87), (u - 1.15, 4.1, 0.87), (u + 1.15, 4.1, 0.87), (u + 1.15, 0.1, 0.87), (u - 1.15, 0.1, 0.87))
            lines.append(np.array([(u + 1.15 * math.cos(a), 4.1 + 1.15 * math.sin(a), 0.84) for a in np.linspace(0, 2 * math.pi, 25)]))
        # proscenium legs and the crown's arch and hem
        add((s * 6.9, 0, 0.76), (s * 4.85, 6.68, 0.76))
        lines.append(np.array([(s * 7.55 * t, 8.95 - 2 * t * t, 0.79) for t in np.linspace(0, 1, 25)]))
        lines.append(np.array([(s * 7.55 * t, 8.02 - 1.92 * t - 0.78 * abs(math.sin(2 * math.pi * t)), 0.95)
                               for t in np.linspace(0, 1, 49)]))
        # light rail housing
        add((s * 3, 7.56, 0.73), (s * 13, 7.56, 0.73), (s * 13, 8.6, 0.73), (s * 3, 8.6, 0.73))
        # stair sides and landing
        add((s * 6.89, 0, -0.6), (s * 4.89, 3.24, -6.9), (s * 4.89, 3.24, -8))
        add((s * 6.89, 1, -0.6), (s * 4.89, 4.24, -6.9))
    lines.append(np.array([(1.47 * math.cos(a), 10.15 + 1.47 * math.sin(a), 1.04) for a in np.linspace(0, 2 * math.pi, 33)]))
    # a few stair nosings
    for i in range(0, 18, 3):
        z = -0.6 - i * 0.35
        wdt = (14 - 4 * i / 18) / 2
        add((-wdt, (i + 1) * 0.18, z), (wdt, (i + 1) * 0.18, z))
    # windows over the landing
    for i in range(8):
        x = (i - 3.5) * 1.76
        add((x - 0.84, 3.24, -7.93), (x - 0.84, 5.94, -7.93), (x + 0.84, 5.94, -7.93), (x + 0.84, 3.24, -7.93))
        lines.append(np.array([(x + 0.85 * math.cos(a), 5.94 + 0.85 * math.sin(a), -7.95) for a in np.linspace(0, math.pi, 13)]))
    lines.append(np.array([(0.92 * math.cos(a), 7.51 + 0.92 * math.sin(a), -7.8) for a in np.linspace(0, 2 * math.pi, 25)]))
    return lines


def draw(image, cam, colour=(0, 255, 255)):
    import cv2

    h, w = image.shape[:2]
    for line in stage_lines():
        p = project(cam, line, w, h)
        for a, b in zip(p, p[1:]):
            if np.isnan(a).any() or np.isnan(b).any():
                continue
            if max(abs(a).max(), abs(b).max()) > 20000:
                continue
            cv2.line(image, tuple(int(v) for v in a), tuple(int(v) for v in b), colour, 1, cv2.LINE_AA)
    return image


if __name__ == "__main__":
    import cv2

    img = cv2.imread(sys.argv[1])
    t = float(sys.argv[2])
    cam = sample(takes(), t)
    draw(img, cam)
    cv2.imwrite(sys.argv[3], img)
    print(" ".join(f"{v:.2f}" for v in cam))
