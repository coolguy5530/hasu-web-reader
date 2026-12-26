"""Link the detected people within each take of a movie song into tracks (M18; Hikari's tools/hikari/tracks.py).

    uv run --no-project --with numpy --with scipy --with opencv-python-headless python -I tools/movie/tracks.py --song hanasakeba

A detection belongs to at most one track and tracks never cross a cut. Writes Local/<song>-fit/tracks.json. Each
track carries its head points, boxes and colour samples (names.py names it).
"""

import argparse
import json
import sys
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
from scipy.optimize import linear_sum_assignment

sys.path.insert(0, str(Path(__file__).resolve().parent))
from song import song  # noqa: E402

W, H = 768, 432


class Detections:
    def __init__(self, s):
        self.s = s

    @lru_cache(maxsize=4096)
    def __call__(self, n):
        """Kept detection indices, boxes and keypoints of song frame n, at 768 x 432."""
        with np.load(self.s.work / "poses" / f"{n:04}.npz") as d:
            b, k = d["b"], d["k"]
        keep = (b[:, 4] >= 0.3) & (b[:, 3] - b[:, 1] >= 22) if len(b) else np.zeros(0, bool)
        return np.flatnonzero(keep), b, k

    @lru_cache(maxsize=64)
    def image(self, n):
        """Song frame n at 768 x 432 in Lab, for colours."""
        im = cv2.imread(str(self.s.work / "frames" / f"{n:04}.jpg"))
        return cv2.cvtColor(cv2.resize(im, (W, H), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2LAB).astype(np.float32)


def head(b, k):
    """Eye centre, or the top of the box for a back or a profile."""
    eyes = k[:, 1:3]
    ok = eyes[:, :, 2].min(1) > 0.4
    h = b[:, 3] - b[:, 1]
    top = np.stack([(b[:, 0] + b[:, 2]) / 2, b[:, 1] + 0.1 * h], 1)
    return np.where(ok[:, None], eyes[:, :, :2].mean(1), top)


def patch(image, x0, y0, x1, y1):
    crop = image[int(max(0, y0)):int(max(1, min(H, y1))), int(max(0, x0)):int(max(1, min(W, x1)))]
    return np.median(crop.reshape(-1, 3), 0) if crop.size else np.full(3, np.nan)


def colours(image, b, k, h):
    """Hair (above the head point), and the outfit's lower half (hips to knees), as Lab medians."""
    out = []
    for box, kp, (x, y) in zip(b, k, h):
        size = box[3] - box[1]
        r = max(3, 0.05 * size)
        hair = patch(image, x - r, y - 1.4 * r, x + r, y + 0.2 * r)
        hips = kp[[11, 12]]
        knees = kp[[13, 14]]
        if hips[:, 2].min() > 0.4:
            hx, hy = hips[:, :2].mean(0)
            ky = knees[:, 1].mean() if knees[:, 2].min() > 0.4 else hy + 0.25 * size
            half = max(3, abs(hips[0, 0] - hips[1, 0]) * 0.7)
            skirt = patch(image, hx - half, hy, hx + half, hy + 0.6 * (ky - hy))
        else:
            skirt = np.full(3, np.nan)
        out.append(np.r_[hair, skirt])
    return np.array(out)


def link(det, lo, hi):
    tracks, live = [], []
    for n in range(lo, hi):
        ids, b, k = det(n)
        b, k = b[ids], k[ids]
        if not len(ids):
            continue
        h = head(b, k)
        size = b[:, 3] - b[:, 1]
        col = colours(det.image(n), b, k, h)
        cost = np.full((len(live), len(ids)), 9.0)
        for i, t in enumerate(live):
            gap = n - t["frames"][-1]
            if gap > 6:
                continue
            last_head, last_box = np.array(t["head"][-1]), np.array(t["box"][-1])
            scale = (last_box[3] - last_box[1] + size) / 2
            d = np.linalg.norm(h - last_head, axis=1) / (0.3 * scale)
            d += 0.6 * np.abs(np.log(size / (last_box[3] - last_box[1])))
            shade = np.linalg.norm(col[:, :3] - np.array(t["colour"][:3]), axis=1)
            d += 0.12 * np.nan_to_num(np.minimum(shade, 60) / 30, nan=0.5)
            cost[i] = d / (1 + 0.25 * (gap - 1))
        rows, cols = linear_sum_assignment(cost) if len(live) else ([], [])
        used = set()
        for r, c in zip(rows, cols):
            if cost[r, c] < 0.45:
                t = live[r]
                t["frames"].append(n)
                t["det"].append(int(ids[c]))
                t["head"].append(h[c].tolist())
                t["box"].append(b[c, :4].tolist())
                t["samples"].append(np.nan_to_num(col[c], nan=-1).tolist())
                if np.isfinite(col[c, :3]).all():
                    t["colour"] = (0.7 * np.array(t["colour"]) + 0.3 * np.nan_to_num(col[c], nan=128)).tolist()
                used.add(c)
        for c in range(len(ids)):
            if c not in used:
                t = {"frames": [n], "det": [int(ids[c])], "head": [h[c].tolist()], "box": [b[c, :4].tolist()],
                     "samples": [np.nan_to_num(col[c], nan=-1).tolist()], "colour": np.nan_to_num(col[c], nan=128).tolist()}
                tracks.append(t)
                live.append(t)
        live = [t for t in live if n - t["frames"][-1] <= 6]
    return [t for t in tracks if len(t["frames"]) >= 3]


def build(s):
    det = Detections(s)
    out = {s_: link(det, lo, hi) for s_, (lo, hi) in enumerate(zip(s.bounds, s.bounds[1:]))}
    (s.work / "tracks.json").write_text(json.dumps(out))
    return out


def load(s):
    return {int(k): v for k, v in json.loads((s.work / "tracks.json").read_text()).items()}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--song", required=True)
    s = song(parser.parse_args().song)
    t = build(s)
    print(len(t), "takes,", sum(len(v) for v in t.values()), "tracks")
