"""How a movie song's fit lines up with the film before Unity draws it, on the frames the fit held back (M19).

    uv run --no-project --with numpy --with scipy --with opencv-python-headless python -I tools/motion_prior/fitcheck.py \
        --song hanasakeba [Local/motion-prior/runs/<name>/preview.npy ...]

check_alignment.py's rules (every sixth frame, named, confident, inside the picture) against fit.py's projected joints
(preview.npy, the detector's marks on her drawn body) instead of Unity's bones. A member counts where place.py has her
in the take (place.npz "active"), not where Unity drew her, so its joints aren't quite check_alignment's set: compare
fits with fitcheck, and Unity renders with check_alignment. It's quick enough to compare the prior's weights before any
Unity run. Without arguments it reads the song's own Local/<song>-fit/preview.npy.
"""

import argparse
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "movie"))
from measured import observed  # noqa: E402
from song import song  # noqa: E402


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--song", required=True)
    parser.add_argument("previews", nargs="*", type=Path)
    args = parser.parse_args()
    s = song(args.song)
    active = np.load(s.work / "place.npz")["active"].astype(bool)
    poses, cost = observed(s)
    obs = poses[:, :, [1, 2, *range(5, 17)]]
    inside = (obs[..., 0] > 1) & (obs[..., 0] < 767) & (obs[..., 1] > 1) & (obs[..., 1] < 431) & (obs[..., 2] > 0.58)
    named = active & (cost < 0.65)
    held = inside & (named & (np.arange(s.frames) % 6 == 3)[:, None])[..., None]
    every = inside & named[..., None]
    for path in args.previews or [s.work / "preview.npy"]:
        p = np.load(path)[:, :, 1:15]
        error = np.linalg.norm(p - obs[..., :2], axis=-1)
        rows = [("held back, all joints", error[held]), ("held back, elbows and wrists", error[:, :, 4:8][held[:, :, 4:8]]),
                ("held back, knees and ankles", error[:, :, 10:14][held[:, :, 10:14]]),
                ("every named frame", error[every])]
        print(path)
        for label, e in rows:
            print(f"  {label}: median {np.median(e):.2f} px ({np.median(e) / 768 * 100:.2f}% of the width), "
                  f"90th percentile {np.percentile(e, 90):.2f} px, n={len(e)}")


if __name__ == "__main__":
    main()
