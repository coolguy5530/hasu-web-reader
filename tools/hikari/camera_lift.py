"""Correct a shot's camera height from the named dancers' feet.

uv run --with numpy --with scipy --with opencv-python python -B tools/hikari/camera_lift.py SHOT ... [--write]

For each named detection seen head to foot, apparent size gives her depth
(place.size_depth, as the marks use); at that depth her ankles must sit on the
deck. The difference is how far the eye must move. The camera measured is the
keys' own (with the stage-mark dolly), not the one HikariDance draws: when the
keys are wrong the fit hides it in its per-shot lens and shift corrections,
which then zoom and move the scenery too (shots 10, 11 and 18 had x1.28-1.59
and about -0.5 m before their keys came down, then about x1.0). The fit's
corrections are printed for each shot, so a fix shows as them shrinking. Moving it straight up keeps
its orientation, so the horizon and the far gallery stay where the camera fit
put them. Each key gets the median of the detections nearest it (at least
MIN). Between measured keys the lift is interpolated. After the last one it
tapers to nothing at the next key where the camera has come down to the
dancers (eye under 1.5 m), or holds while the camera stays above them until
the track ends; keys before the first measured one, and the crane after the
track, keep their values. --write adds the lift to each key's height in
Assets/Campus/Scripts/HikariCamera.cs. Then rerun the HIKARI_CALIBRATE pass
(camera.txt) and fit.py before measuring again: the tool refuses to write
while camera.txt and the keys disagree.
"""

import argparse
import re
from pathlib import Path

import numpy as np

from blocking import N, bounds, cam
from labels import identities, keypoints
from paths import destination
import place

SOURCE = Path(__file__).resolve().parents[2] / "Assets/Campus/Scripts/HikariCamera.cs"
KEY = re.compile(r"new Key\(([^)]*)\)")
MIN = 8
ANKLE = 0.079  # fit.py's lowest foot joint over the deck
ABOVE = 1.5


def samples():
    """(frame, lift in m) for every usable named detection."""
    data = destination.read_bytes()
    if data[:4] != b"HSD2":
        raise SystemExit(f"{destination} is not an HSD2 track")
    track = np.frombuffer(data, "<f4", offset=4).reshape(N, 276)
    E, f = place.camera(track[:, 275]), place.foc
    pick, _ = identities()
    k = keypoints(pick)
    out = []
    for n, j in zip(*np.nonzero(pick >= 0)):
        kk = k[n, j]
        whole = place.standing(kk)
        if whole is None or min(kk[1, 2], kk[2, 2], kk[15, 2], kk[16, 2]) < 0.6:
            continue
        eyes, feet = whole
        length = np.linalg.norm(eyes - feet)
        if length < 25:
            continue
        depth = place.size_depth(n, eyes, length, place.SPANS[j, 0], E, f[n])
        ankles = E[n] + depth * place.ray(n, feet, E, f[n])[1]
        out.append((n, ANKLE - ankles[1]))
    return np.array(out)


def keys(text):
    """Every Key in the file: (match, frame, pitch, range, height)."""
    found = []
    for m in KEY.finditer(text):
        a = [float(v.strip().rstrip("f")) for v in m.group(1).split(",")]
        found.append((m, int(a[0]), a[2], a[3], a[6]))
    return found


def eye_height(pitch, rng, height):
    return height + rng * np.sin(np.deg2rad(pitch))


def lifts(shot, found, data):
    lo, hi = bounds[shot : shot + 2]
    mine = [f for f in found if lo <= f[1] < hi]
    frames = np.array([f[1] for f in mine])
    eyes = np.array([eye_height(p, r, h) for _, _, p, r, h in mine])
    edges = [lo] + [(a + b) / 2 for a, b in zip(frames, frames[1:])] + [hi]
    lift = np.full(len(mine), np.nan)
    for i in range(len(mine)):
        v = data[(data[:, 0] >= edges[i]) & (data[:, 0] < edges[i + 1]), 1]
        if len(v) >= MIN:
            lift[i] = np.median(v)
    known = np.flatnonzero(~np.isnan(lift))
    if not len(known):
        return mine, np.zeros(len(mine))
    first, last = known[0], known[-1]
    out = np.zeros(len(mine))
    idx = np.arange(len(mine))
    between = (idx >= first) & (idx <= last)
    out[between] = np.interp(idx[between], known, lift[known])
    after = idx[idx > last]
    low = [i for i in after if eyes[i] < ABOVE]
    stop = low[0] if low else None
    for i in after:
        if stop is not None and i >= stop:
            break
        if stop is not None:
            # Taper to nothing by the key where the camera reaches the dancers.
            out[i] = lift[last] * (frames[stop] - frames[i]) / (frames[stop] - frames[last])
        elif frames[i] < N:
            out[i] = lift[last]
    # Keep a moved eye above the flowers.
    for i in np.flatnonzero(out):
        out[i] = max(out[i], 0.3 - eyes[i])
    return mine, out


def stale(found, shots):
    """Keys of these shots whose eye differs from camera.txt at their frame."""
    bad = []
    for _, frame, pitch, rng, height in found:
        if any(bounds[s] <= frame < bounds[s + 1] for s in shots) and frame < N:
            if abs(cam[frame, 3] - max(0.12, eye_height(pitch, rng, height))) > 0.01:
                bad.append(frame)
    return bad


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("shots", type=int, nargs="+")
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    text = SOURCE.read_text()
    found = keys(text)
    bad = stale(found, args.shots)
    if bad:
        print(f"camera.txt does not match the keys at frames {bad}: rerun HIKARI_CALIBRATE and fit.py first")
        if args.write:
            raise SystemExit(1)
    data, track = samples(), np.frombuffer(destination.read_bytes(), "<f4", offset=4).reshape(N, 276)
    edits = []
    for shot in args.shots:
        lo, hi = bounds[shot : shot + 2]
        c = np.median(track[lo:hi, 272:275], axis=0)
        print(f"shot {shot:2d}: the fit's corrections, shift x {c[0]:+.2f} y {c[1]:+.2f} m, lens x{np.exp(c[2]):.2f}")
        mine, lift = lifts(shot, found, data)
        for (m, frame, pitch, rng, height), dz in zip(mine, lift):
            print(f"shot {shot:2d} key {frame:4d}: eye {eye_height(pitch, rng, height):5.2f} m, "
                  f"height {height:.3f} -> {height + dz:.3f} ({dz:+.3f} m)")
            if abs(dz) >= 0.005:
                parts = m.group(1).split(",")
                parts[6] = f" {round(height + dz, 2):g}f"
                edits.append((m.start(1), m.end(1), ",".join(parts)))
    if args.write:
        for start, end, body in sorted(edits, reverse=True):
            text = text[:start] + body + text[end:]
        SOURCE.write_text(text)
        print(f"wrote {len(edits)} keys to {SOURCE.name}")


if __name__ == "__main__":
    main()
