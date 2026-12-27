"""How well a movie song's dance, as Unity drew it, lines up with the film (M18; Hikari's
tools/hikari/check_alignment.py).

    uv run --no-project --with numpy --with scipy --with opencv-python-headless python -I tools/movie/check_alignment.py --song hanasakeba [--before old-bones.bin]

Reads measured.py's recording. Ankles: at least one should stay put unless both feet are off the floor. Joints: against
confident named detections on the frames the fit held back (every sixth), in pixels at 768 by 432; they measure
projected joints, not the whole silhouette. --before compares an earlier recording on the same frames.
"""

import argparse
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from measured import BONES, bones, observed  # noqa: E402
from song import song  # noqa: E402


def steady(s, obs, ok, half=2):
    """The film's joints averaged over 2 * half + 1 frames within each take, and where all of them were confident."""
    ref = np.zeros(obs.shape[:-1] + (2,))
    sure = np.zeros(ok.shape, bool)
    for l, r in zip(s.bounds, s.bounds[1:]):
        for n in range(l + half, r - half):
            window = ok[n - half : n + half + 1]
            sure[n] = window.all(0)
            ref[n] = obs[n - half : n + half + 1, ..., :2].mean(0)
    return ref, sure


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--song", required=True)
    parser.add_argument("--before", type=Path, help="Earlier bones.bin for the same frames")
    args = parser.parse_args()
    s = song(args.song)
    M = len(s.cast)
    captures = {"after": bones(s)}
    if args.before:
        captures = {"before": np.fromfile(args.before, "<f4").reshape(s.frames, M, BONES, 5), **captures}
    visible = np.logical_and.reduce([p[:, :, 17, 1] > 0.2 for p in captures.values()])
    same = visible[:-1] & visible[1:]
    same[np.array(s.bounds[1:-1]) - 1] = False
    for name, p in captures.items():
        feet = p[:, :, 13:15, :3]
        delta = np.diff(feet[..., [0, 2]], axis=0)
        speed = np.linalg.norm(delta, axis=-1) * 24000 / 1001
        print(f"{name}: both ankles faster than 10 cm/s in {(speed.min(2)[same] > .1).sum()}/{same.sum()} pairs")
        # Sliding: a foot on the floor (within 2 cm of its lowest in the take) moving across it.
        low = np.zeros(feet.shape[:3], bool)
        for l, r in zip(s.bounds, s.bounds[1:]):
            y = feet[l:r, ..., 1]
            low[l:r] = y < np.where(visible[l:r, :, None], y, np.inf).min(0, keepdims=True) + 0.02
        planted = low[:-1] & low[1:] & same[..., None]
        slide = speed[planted]
        print(f"{name}: planted feet sliding faster than 3 cm/s in {(slide > .03).mean() * 100:.1f}% of {planted.sum()} "
              f"foot-frames (median {np.median(slide) * 100:.2f} cm/s)")
    poses, cost = observed(s)
    obs = poses[:, :, [1, 2, *range(5, 17)]]
    valid = visible & (cost < 0.65) & ((np.arange(s.frames) % 6 == 3)[:, None])
    keep = ((obs[..., 2] > 0.58) & valid[..., None] & (obs[..., 0] > 1) & (obs[..., 0] < 767) & (obs[..., 1] > 1)
            & (obs[..., 1] < 431))
    eyes = keep[:, :, :2].all(2)
    named = visible & (cost < 0.65)
    every = ((obs[..., 2] > 0.58) & named[..., None] & (obs[..., 0] > 1) & (obs[..., 0] < 767) & (obs[..., 1] > 1)
             & (obs[..., 1] < 431))
    # What's drawn: Unity's bones as they are (fit.py's keypoint offsets are a couple of centimetres).
    for name, p in captures.items():
        error = np.linalg.norm(p[:, :, 1:15, 3:] - obs[..., :2], axis=-1)
        # The overlay as a share of the picture's width (768 px), every named frame and the held-back ones.
        print(f"{name}: overlay error, median {np.median(error[every]) / 768 * 100:.2f}% of the width over every named "
              f"frame, {np.median(error[keep]) / 768 * 100:.2f}% held back")
        # The same against the film's joints smoothed over five frames within a take (the detector's frame-to-frame
        # jitter, about 0.5% of the width, out of the reference; a joint must be confident in all five).
        ref, sure = steady(s, obs, every)
        off = np.linalg.norm(p[:, :, 1:15, 3:] - ref, axis=-1)
        print(f"{name}: overlay error against the smoothed film, median {np.median(off[sure]) / 768 * 100:.2f}% "
              f"({np.median(off[sure]):.2f} px over {sure.sum()} joints)")
        for label, values in (("all joints", error[keep]), ("eyes", error[:, :, :2][eyes].ravel()),
                              ("elbows and wrists", error[:, :, 4:8][keep[:, :, 4:8]]),
                              ("knees and ankles", error[:, :, 10:14][keep[:, :, 10:14]])):
            print(f"{name}: {label}, n={len(values)}, median {np.median(values):.2f} px, "
                  f"90th percentile {np.percentile(values, 90):.2f} px")


if __name__ == "__main__":
    main()
