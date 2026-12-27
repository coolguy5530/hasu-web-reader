"""Move takes' camera keys in HanaSakebaCamera.cs (M18): each key's target shifted by its take's move, so the take keeps
its motion and the set is seen from where its members' size puts the camera.

    uv run --no-project --with numpy --with scipy --with opencv-python-headless python -I tools/movie/rekey.py --song hanasakeba [--skip 0,4,90]

Reads the moves place.py solved (Local/<song>-fit/place.npz) and writes them into the keys of every take that moved,
except those skipped (takes whose set camera comes from marked landmarks instead). A take whose move changes through it
(the camera's push-in or pull-out, from its members' depths) gets keys every few frames. Rerun camera.py and place.py
after: the moved takes then need no move.
"""

import argparse
import re
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from song import movie_seconds, song  # noqa: E402
from wire import CAMERA, sample, takes as read_takes  # noqa: E402


def number(v):
    """A key value in the file's style: whole numbers bare, others to two places with C#'s f."""
    if abs(v - round(v)) < 0.005:
        return str(int(round(v)))
    return f"{v:.2f}".rstrip("0").rstrip(".") + "f"


def shifted(key, move):
    args = [a.strip() for a in key.split(",")]
    for i in range(3):
        args[1 + i] = number(float(args[1 + i].rstrip("f")) + move[i])
    return ", ".join(args)


def dense(s, take, keyed, shift, every=4):
    """A take's keys every few film frames: the camera as keyed, its target moved by that frame's move (a push-in or
    pull-out the old keys didn't have). The take's first key keeps its time (it may start before the song)."""
    lo, hi = s.bounds[take : take + 2]
    frames = sorted(set(range(lo, hi, every)) | {hi - 1})
    out = []
    for n in frames:
        t = movie_seconds(s.first + n)
        cam = sample(keyed, t)
        x, y, z = cam[:3] + shift[n]
        start = keyed[take][0][0] if n == lo else t
        values = [f"{start:.3f}", number(x), number(y), number(z), number(cam[3]), number(cam[4]), number(cam[5]),
                  number(cam[6])]
        if abs(cam[7]) > 0.005:
            values.append(number(cam[7]))
        out.append(f"K({', '.join(values)})")
    return ", ".join(out)


def rekey(text, moves, s=None, shift=None, travelling=()):
    """The file's text with each listed take's keys moved: moves maps take index to (x, y, z); a travelling take's keys
    are rewritten densely from its per-frame move."""
    keyed = read_takes()
    takes = list(re.finditer(r"new Take\((.*?\))\),\n", text, re.S))
    out, last = [], 0
    for i, m in enumerate(takes):
        if i in travelling:
            body = dense(s, i, keyed, shift)
        elif i in moves:
            body = re.sub(r"K\(([^)]*)\)", lambda k: f"K({shifted(k.group(1), moves[i])})", m.group(1))
        else:
            continue
        out += [text[last : m.start(1)], body]
        last = m.end(1)
    return "".join(out) + text[last:]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--song", required=True)
    parser.add_argument("--skip", default="")
    args = parser.parse_args()
    s = song(args.song)
    skip = {int(t) for t in args.skip.split(",") if t}
    shift = np.load(s.work / "place.npz")["shift"]
    spans = [(t, shift[s.bounds[t] : s.bounds[t + 1]]) for t in range(len(s.bounds) - 1) if t not in skip]
    travelling = {t for t, v in spans if np.linalg.norm(v - v[0], axis=1).max() > 0.05}
    moves = {t: v[0] for t, v in spans if t not in travelling and np.linalg.norm(v[0]) > 0.05}
    CAMERA.write_text(rekey(CAMERA.read_text(encoding="utf-8"), moves, s, shift, travelling), encoding="utf-8")
    print("moved", len(moves), "takes' keys:", sorted(moves), "; rekeyed densely", len(travelling), sorted(travelling))


if __name__ == "__main__":
    main()
