"""Link the detected people within each shot into tracks.

Each track is named once in labels.py. A detection belongs to at most one
track, and tracks never cross a cut.
"""

import json
from functools import lru_cache

import cv2
import numpy as np
from scipy.optimize import linear_sum_assignment

from blocking import bounds
from paths import local, work


@lru_cache(maxsize=None)
def detections(n):
    with np.load(work / "poses" / f"{n:04}.npz") as d:
        b, k = d["b"], d["k"]
    # The 1080p pass covers the larger people. Keep the first pass elsewhere.
    # The head points in labels.py were checked with it, so it is required.
    fine = np.load(work / "landmarks" / f"{n:04}.npy")
    better = fine[:, :, 2].mean(1) > 0
    k = np.where(better[:, None, None], fine, k)
    keep = (b[:, 4] >= 0.3) & (b[:, 3] - b[:, 1] >= 22)
    return np.flatnonzero(keep), b, k


def head(b, k):
    """Eye center, or the top of the box for a back or a profile."""
    eyes = k[:, 1:3]
    ok = eyes[:, :, 2].min(1) > 0.4
    h = b[:, 3] - b[:, 1]
    top = np.stack([(b[:, 0] + b[:, 2]) / 2, b[:, 1] + 0.1 * h], 1)
    return np.where(ok[:, None], eyes[:, :, :2].mean(1), top)


def hair(n, h, size):
    """Median color around the head point: bangs from the front, hair from behind."""
    image = cv2.cvtColor(cv2.resize(cv2.imread(str(local / "hd" / f"{n:04}.jpg")), (768, 432),
                                    interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2LAB).astype(np.float32)
    out = []
    for (x, y), z in zip(h, size):
        r = max(3, 0.05 * z)
        crop = image[int(max(0, y - 1.3 * r)):int(max(1, y + 0.3 * r)), int(max(0, x - r)):int(max(1, x + r))]
        out.append(np.median(crop.reshape(-1, 3), 0) if crop.size else np.full(3, np.nan))
    return np.array(out)


def link(lo, hi):
    tracks = []
    live = []
    for n in range(lo, hi):
        ids, b, k = detections(n)
        b, k = b[ids], k[ids]
        if not len(ids):
            continue
        h = head(b, k)
        size = b[:, 3] - b[:, 1]
        color = hair(n, h, size)
        cost = np.full((len(live), len(ids)), 9.0)
        for i, t in enumerate(live):
            gap = n - t["frames"][-1]
            if gap > 6:
                continue
            last_head, last_box = np.array(t["head"][-1]), np.array(t["box"][-1])
            scale = (last_box[3] - last_box[1] + size) / 2
            d = np.linalg.norm(h - last_head, axis=1) / (0.3 * scale)
            d += 0.6 * np.abs(np.log(size / (last_box[3] - last_box[1])))
            # A change of hair color means a different person, even close by.
            shade = np.linalg.norm(color - np.array(t["color"]), axis=1)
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
                if np.isfinite(color[c]).all():
                    t["color"] = (0.7 * np.array(t["color"]) + 0.3 * color[c]).tolist()
                used.add(c)
        for c in range(len(ids)):
            if c not in used:
                t = {"frames": [n], "det": [int(ids[c])], "head": [h[c].tolist()], "box": [b[c, :4].tolist()],
                     "color": np.nan_to_num(color[c], nan=128).tolist()}
                tracks.append(t)
                live.append(t)
        live = [t for t in live if n - t["frames"][-1] <= 6]
    return [t for t in tracks if len(t["frames"]) >= 4]


def build():
    out = {}
    for s, (lo, hi) in enumerate(zip(bounds, bounds[1:])):
        out[s] = link(lo, hi)
    (work / "tracks.json").write_text(json.dumps(out))
    return out


def load():
    return {int(k): v for k, v in json.loads((work / "tracks.json").read_text()).items()}


if __name__ == "__main__":
    t = build()
    for s, v in t.items():
        print(s, bounds[s], len(v), [len(x["frames"]) for x in v][:20])
