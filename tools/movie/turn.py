"""Turn, tilt, zoom and raise takes' cameras in HanaSakebaCamera.cs (M18), from a frame-by-frame review against the film.

    uv run --no-project --with numpy python -I tools/movie/turn.py corrections.json

corrections.json: {"take": {"turn": degrees right (+) or left (-), "tilt": degrees up (+) or down (-), "zoom": tighter
(>1) or wider (<1), "rise": metres up (+) or down (-), "to": {the same, at the take's last key}}, ...}; any may be left
out. Each key turns about its own eye, so the take keeps its motion; with "to" the change runs from the first key's to
the last's by time, which adds a pan, tilt, push-in or crane the take was missing. The changes are relative to the
keys as they are, so a corrections file is applied once: running it again turns the takes again. Rerun camera.py,
place.py (and rekey.py) and fit.py after: the members are placed through the turned camera.
"""

import json
import math
import re
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rekey import number  # noqa: E402
from wire import CAMERA, rotation  # noqa: E402


def turned(key, turn=0.0, tilt=0.0, zoom=1.0, rise=0.0):
    a = [x.strip() for x in key.split(",")]
    v = [float(x.rstrip("f")) for x in a]
    v += [0.0] * (9 - len(v))
    t, x, y, z, yaw, pitch, rng, lens, bank = v
    eye = np.array([x, y, z]) + rotation(pitch, yaw, bank) @ np.array([0, 0, -rng])
    eye[1] += rise
    # Unity's pitch is positive looking down; a tilt up lowers it. A turn right raises yaw.
    yaw, pitch = yaw + turn, pitch - tilt
    lens = math.degrees(2 * math.atan(math.tan(math.radians(lens) / 2) / zoom))
    target = eye + rotation(pitch, yaw, bank) @ np.array([0, 0, rng])
    out = [a[0], number(target[0]), number(target[1]), number(target[2]), number(yaw), number(pitch), a[6], number(lens)]
    if abs(bank) > 0.005:
        out.append(number(bank))
    return ", ".join(out)


def main():
    fixes = {int(k): v for k, v in json.load(open(sys.argv[1])).items()}
    text = CAMERA.read_text(encoding="utf-8")
    takes = list(re.finditer(r"new Take\((.*?\))\),\n", text, re.S))
    unknown = sorted(set(fixes) - set(range(len(takes))))
    if unknown:
        raise SystemExit(f"no such takes in {CAMERA.name} ({len(takes)} found): {unknown}")
    out, last = [], 0
    for i, m in enumerate(takes):
        if i not in fixes:
            continue
        f = fixes[i]
        to = {**f, **f.get("to", {})}
        keys = re.findall(r"K\(([^)]*)\)", m.group(1))
        t0, t1 = (float(keys[j].split(",")[0]) for j in (0, -1))

        def fixed(k):
            u = (float(k.group(1).split(",")[0]) - t0) / (t1 - t0) if t1 > t0 else 0.0
            at = lambda name, rest: (1 - u) * f.get(name, rest) + u * to.get(name, rest)
            return "K(" + turned(k.group(1), at("turn", 0), at("tilt", 0), at("zoom", 1), at("rise", 0)) + ")"

        body = re.sub(r"K\(([^)]*)\)", fixed, m.group(1))
        out += [text[last : m.start(1)], body]
        last = m.end(1)
    CAMERA.write_text("".join(out) + text[last:], encoding="utf-8")
    print("turned", len(fixes), "takes:", sorted(fixes))


if __name__ == "__main__":
    main()
