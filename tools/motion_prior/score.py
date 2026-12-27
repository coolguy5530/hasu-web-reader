"""How human a film dance track moves, against the members' own motion in the concerts' songs (M19).

    uv run --no-project --with numpy python -I tools/motion_prior/score.py Local/hanasakeba-dance.bin \
        ~/.cache/hasu-campus/hikari-dance.bin [--members 11]

Needs stats.py's out/motion-prior/stats.json. A track is cut into runs where a member is shown within one take (the
song's cuts: tools/movie/song.py, or tools/hikari/blocking.py's shot bounds for Hikari), so a pose that changes at a
camera cut isn't counted as motion. The film's spine channels are scaled to the game's way of bending: MovieDance
writes a fitted spine value to the chest too and half of it to the upper chest (2.5 times it in all), while the game's
chest is twice its spine and its upper chest still (stats.json "derived"). Per channel, over the shown member-frames, it
reports:
- out of range: outside the training songs' 0.1-99.9 percentile;
- too fast and too sudden: speed or acceleration over the training songs' 99.9th percentile, scaled up by how much the
  30 Hz recordings exceed the 15 Hz ones there (stats.json "rate_factor");
- the median and 99th-percentile speed as a share of the concerts' (far below 1: a limb held still; above: jitter);
- the arms' share of frames at the fit's resting arm (tools/movie/gestures.py LOW).
The held-out concert songs are scored the same way, as the reference: about 0.2%, 0.1% and 0.1% by construction.
Writes out/motion-prior/score-<track>.json (git-ignored).
"""

import argparse
import ast
import json
import re
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import CASTS, CHANNEL_NAMES, CHARACTERS, FPS, GROUPS, OUT, ROOT, load_dataset, read_track  # noqa: E402
from common import root_channels, span_channels  # noqa: E402

REST = np.array([-0.31, 0.21, 0.08, 0.92])  # tools/movie/gestures.py LOW
REST_RADIUS = 0.1
SCORED = 25  # the concerts' body height has no counterpart in the film tracks (MovieDance stands her on her floor)


def cuts_for(path: Path, frames: int) -> list:
    if "hanasakeba" in path.name:
        sys.path.insert(0, str(ROOT / "tools" / "movie"))
        from song import song
        return [0, *song("hanasakeba").cuts, frames]
    if "hikari" in path.name:
        text = (ROOT / "tools" / "hikari" / "blocking.py").read_text()
        bounds = ast.literal_eval(re.search(r"^bounds = (\[.*?\])", text, re.S | re.M).group(1))
        return sorted({0, *[b for b in bounds if 0 < b < frames], frames})
    return [0, frames]


def torso_scale(stats: dict) -> np.ndarray:
    """Per spine axis, what a film spine value is as the game's spine muscle: the same bend spread over spine, chest and
    upper chest (1 + 1 + 0.5 in MovieDance; 1 + the measured chest and upper chest coefficients in the game)."""
    d = stats["derived"]
    axes = [("chest front-back", "upper chest front-back"), ("chest left-right", "upper chest left-right"),
            ("chest twist", "upper chest twist")]
    return np.array([2.5 / (1 + d[c]["coef"][16 + k] + d[u]["coef"][16 + k]) for k, (c, u) in enumerate(axes)])


def film_pieces(track: dict, bounds: list, torso: np.ndarray) -> dict:
    """Per member, the runs shown within a take, as (frames x 26) channel arrays (body height zero)."""
    muscles = track["muscles"].copy()
    muscles[:, :, 16:19] *= torso
    out = {}
    N, M = track["shown"].shape
    for j in range(M):
        pieces = []
        for a, b in zip(bounds[:-1], bounds[1:]):
            shown = np.r_[False, track["shown"][a:b, j], False]
            edges = np.flatnonzero(np.diff(shown.astype(int)))
            for s, e in zip(edges[::2] + a, edges[1::2] + a):
                if e - s < 3:
                    continue
                t = np.arange(s, e) / FPS
                root = root_channels(t, track["xz"][s:e, j], np.deg2rad(track["yaw"][s:e, j]))
                pieces.append(np.c_[muscles[s:e, j], root])
        out[j] = pieces
    return out


def concert_pieces(split: str) -> list:
    body, root, segments = load_dataset()
    return [span_channels(body, root, s) for s in segments if s["split"] == split]


def measure(pieces: list, stats: dict) -> dict:
    vals = np.concatenate(pieces)
    vels = np.concatenate([np.diff(p, axis=0) * FPS for p in pieces if len(p) > 1])
    accs = np.concatenate([np.diff(p, 2, axis=0) * FPS * FPS for p in pieces if len(p) > 2])
    value = np.array(stats["value"]["train"])
    speed = np.array(stats["speed"]["train"]) * stats["rate_factor"]["speed"]
    accel = np.array(stats["acceleration"]["train"]) * stats["rate_factor"]["acceleration"]
    lo, hi = value[:, 0], value[:, -1]
    with np.errstate(divide="ignore", invalid="ignore"):
        rows = {
            "frames": len(vals),
            "out_of_range": ((vals < lo) | (vals > hi)).mean(0),
            "too_fast": (np.abs(vels) > speed[:, -1]).mean(0),
            "too_sudden": (np.abs(accs) > accel[:, -1]).mean(0),
            "speed_50": np.median(np.abs(vels), 0) / speed[:, 0],
            "speed_99": np.percentile(np.abs(vels), 99, 0) / speed[:, 2],
        }
    arms = [vals[:, :4], vals[:, 4:8]]
    rows["arm_at_rest"] = float(np.mean([(np.linalg.norm(a - REST, axis=1) < REST_RADIUS).mean() for a in arms]))
    return {k: (np.round(v[:SCORED], 4).tolist() if isinstance(v, np.ndarray) else v) for k, v in rows.items()}


def summary(name: str, m: dict) -> str:
    lines = [f"\n{name}: {m['frames']} member-frames; arms at the resting pose {m['arm_at_rest']:.1%}",
             f"  {'group':<20} {'out of range':>13} {'too fast':>9} {'too sudden':>11} {'speed 50%':>10} {'99%':>6}"]
    for g, idx in GROUPS.items():
        idx = list(idx)
        f = lambda k, agg=np.mean: agg(np.array(m[k])[idx])
        lines.append(f"  {g:<20} {f('out_of_range'):>13.2%} {f('too_fast'):>9.2%} {f('too_sudden'):>11.2%} "
                     f"{f('speed_50', np.median):>9.2f}x {f('speed_99', np.median):>5.2f}x")
    return "\n".join(lines)


def worst(m: dict, n=6) -> str:
    bad = np.array(m["out_of_range"]) + np.array(m["too_fast"]) + np.array(m["too_sudden"])
    order = np.argsort(-bad)[:n]
    return "  worst channels: " + ", ".join(
        f"{CHANNEL_NAMES[i]} ({m['out_of_range'][i]:.1%} out, {m['too_fast'][i]:.1%} fast, "
        f"{m['too_sudden'][i]:.1%} sudden, speed {m['speed_50'][i]:.2f}x)" for i in order)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("tracks", nargs="*", type=Path)
    parser.add_argument("--members", type=int)
    args = parser.parse_args()
    stats = json.loads((OUT / "stats.json").read_text())
    reference = measure(concert_pieces("validation"), stats)
    print(summary("held-out concert songs (reference)", reference))
    for path in args.tracks:
        track = read_track(path, args.members)
        N, M = track["shown"].shape
        pieces = film_pieces(track, cuts_for(path, N), torso_scale(stats))
        overall = measure([p for ps in pieces.values() for p in ps], stats)
        print(summary(f"{path.name} ({track['format']}, {N} frames, {M} members)", overall))
        print(worst(overall))
        song = next((k for k in CASTS if k in path.name), None)
        members = {}
        for j, ps in pieces.items():
            if not ps:
                continue
            who = CHARACTERS[CASTS[song][j]] if song else str(j)
            members[who] = measure(ps, stats)
        print("  per member (out of range / too fast / too sudden, mean over channels; arms at rest):")
        for who, m in members.items():
            print(f"    {who:<8} {np.mean(m['out_of_range']):6.2%} {np.mean(m['too_fast']):6.2%} "
                  f"{np.mean(m['too_sudden']):6.2%}   {m['arm_at_rest']:.0%}")
        OUT.mkdir(parents=True, exist_ok=True)
        (OUT / f"score-{path.stem}.json").write_text(json.dumps(
            {"track": str(path), "channels": CHANNEL_NAMES[:SCORED], "overall": overall, "members": members,
             "reference": reference}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
