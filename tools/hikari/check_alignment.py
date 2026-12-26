"""Report local projection and support errors, using recorded Unity bones.
Run HIKARI_MEASURE on the final track first. An optional earlier capture
gives a paired comparison using the same landmarks and frame pairs.
"""

import argparse
from pathlib import Path

import numpy as np

from blocking import bounds, N
from paths import work
from registration import subjects
from windmill import HEADS, FRAMES, SHOT, TIMES
from blocking import cast
from scipy.interpolate import PchipInterpolator


def read(path):
    return np.fromfile(path, "<f4").reshape(N, 8, 18, 5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--before", type=Path, help="Earlier bones.bin for the same source frames")
    args = parser.parse_args()
    captures = {"after": read(work / "bones.bin")}
    if args.before:
        captures = {"before": read(args.before), **captures}
    visible = np.logical_and.reduce([p[:, :, 17, 1] > 0.2 for p in captures.values()])
    same = visible[:-1] & visible[1:]
    same[np.array(bounds[1:-1]) - 1] = False

    # At least one ankle should be stationary unless both feet are airborne.
    for name, p in captures.items():
        feet = p[:, :, 13:15, :3]
        delta = np.diff(feet[..., [0, 2]], axis=0)
        speed = (np.linalg.norm(delta, axis=-1).min(2) * 24000 / 1001)[same]
        print(f"{name}: both ankles faster than 10 cm/s in {(speed > .1).sum()}/{len(speed)} pairs")

    # Only compare against high-confidence detections omitted from both
    # fitting objectives. Coordinates are in a 768 by 432 reference frame.
    # During the fast spin, score against the manually marked formation
    # separately. Those marks were part of the fit, unlike the held-out set.
    guide = np.stack([PchipInterpolator(TIMES, np.array(HEADS[k]).T)(FRAMES) for k in cast], axis=1)
    for name, p in captures.items():
        center = p[SHOT, :, 1:3, 3:].mean(axis=2)
        miss = np.linalg.norm(center - guide, axis=-1)
        print(f"{name}: windmill formation, median {np.median(miss):.2f} px, max {miss.max():.2f} px")
    poses, cost, focus, _ = subjects()
    observed = poses[:, :, [1, 2, *range(5, 17)]]
    valid = visible & (cost < 0.65) & ((np.arange(N) % 6 == 3)[:, None])
    valid[SHOT] = False
    keep = (
        (observed[..., 2] > 0.58)
        & valid[..., None]
        & (observed[..., 0] > 1)
        & (observed[..., 0] < 767)
        & (observed[..., 1] > 1)
        & (observed[..., 1] < 431)
    )
    featured = (focus > 0) & keep[:, :, :2].all(2)
    for name, p in captures.items():
        delta = p[:, :, 1:15, 3:] - observed[..., :2]
        error = np.linalg.norm(delta, axis=-1)
        for label, values in (
            ("all joints", error[keep]),
            ("featured eyes", error[:, :, :2][featured].ravel()),
            ("elbows and wrists", error[:, :, 4:8][keep[:, :, 4:8]]),
        ):
            print(
                f"{name}: {label}, n={len(values)}, median {np.median(values):.2f} px, "
                f"90th percentile {np.percentile(values, 90):.2f} px"
            )


if __name__ == "__main__":
    main()
