"""The unison cue for hidden arms (M19): a member whose arm the film doesn't show does what the members it shows do.

The members mostly dance in unison, sometimes mirrored (a formation's two sides moving as each other's reflection). So
a hidden arm's guess, per frame, is the median of the shown members' same arm, or of their other arm (mirrored), as
the take's shown members agree best. Unity's arm muscles mean the same on both sides, so mirroring an arm is swapping
left for right.

The members aren't always in unison. In the concerts a member's free arm correlates with the others' median at 0.54
(median over members and songs), and no time shift between their streams improves that. But where the shown members
agree with each other, the guess is good: where their spread is under 0.17 (a fifth of the frames), it misses by 0.56
of what the song's average arm misses by, and where they disagree it's no better than the average. So each guess comes
with a weight (weight()): 1 where the shown members agree, 0 where they don't.

    uv run --no-project --with numpy python -I tools/motion_prior/unison.py [Local/hanasakeba-dance.bin]

tests it:
- **The concerts.** Each member's free arm is guessed from the other members on stage at the same moment, against the
  song's average arm. Only the free arm counts: the other holds the microphone.
- **A film track,** where it's given. Among the arms the fit moved (away from the resting pose), each one is guessed
  from the take's other moved arms, same and mirrored.

Writes out/motion-prior/unison.json.
"""

import json
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import FPS, OUT, load_dataset, read_track, span_channels  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "movie"))
from gestures import LOW as RESTING_ARM  # noqa: E402

REST = np.array(RESTING_ARM)  # the fit's resting arm
MOVED = 0.1  # an arm further than this from the resting pose was fitted to the film


AGREE = (0.17, 0.3)  # the shown members' spread (RMS over the arm's 4 muscles) for full and for no weight


def guess(arms, seen, mirrored=False):
    """Per frame, member and arm, the median of the other members' shown arms (their other arm when mirrored).
    arms: (N, M, 2, 4); seen: (N, M, 2). Returns the guess (NaN where no one else is shown), how many it took and
    their spread."""
    N, M = seen.shape[:2]
    source = arms[:, :, ::-1] if mirrored else arms
    shown = seen[:, :, ::-1] if mirrored else seen
    out = np.full(arms.shape, np.nan)
    spread = np.full(seen.shape, np.nan)
    count = np.zeros(seen.shape, int)
    for j in range(M):
        others = [k for k in range(M) if k != j]
        values = np.where(shown[:, others, :, None], source[:, others], np.nan)
        with np.errstate(all="ignore"):
            out[:, j] = np.nanmedian(values, axis=1) if len(others) else np.nan
            spread[:, j] = np.sqrt(np.nanmean(np.nanvar(values, axis=1), -1)) if len(others) else np.nan
        count[:, j] = shown[:, others].sum(1)
    return out, count, spread


def weight(count, spread):
    """How far to trust a guess: none from fewer than two shown members, full where they agree, fading to none."""
    w = np.clip((AGREE[1] - np.nan_to_num(spread, nan=np.inf)) / (AGREE[1] - AGREE[0]), 0, 1)
    return np.where(count >= 2, w, 0.0)


def concert_test():
    body, root, segments = load_dataset()
    songs = defaultdict(list)
    for s in segments:
        songs[(s["live"], s["song"])].append(s)
    errors, baseline, spreads, used = [], [], [], 0
    for spans in songs.values():
        if len({s["cid"] for s in spans}) < 3:
            continue
        first = min(round(s["start"] * FPS) for s in spans)
        last = max(round(s["start"] * FPS) + s["frames"] for s in spans)
        cids = sorted({s["cid"] for s in spans})
        arms = np.zeros((last - first, len(cids), 2, 4))
        seen = np.zeros((last - first, len(cids), 2), bool)
        for s in spans:
            x = span_channels(body, root, s)
            a = round(s["start"] * FPS) - first
            j = cids.index(s["cid"])
            arms[a : a + len(x), j] = x[:, :8].reshape(-1, 2, 4)
            seen[a : a + len(x), j, 1] = True  # the right arm: the free one in 565 of 590 spans
        g, n, spread = guess(arms, seen)
        ok = seen[:, :, 1] & (n[:, :, 1] >= 3)
        truth = arms[:, :, 1][ok]
        errors.append(g[:, :, 1][ok] - truth)
        baseline.append(truth.mean(0) - truth)
        spreads.append(spread[:, :, 1][ok])
        used += int(ok.sum())
    e, b, s = np.concatenate(errors), np.concatenate(baseline), np.concatenate(spreads)
    rms = lambda x: float(np.sqrt((x ** 2).mean()))
    edges = np.percentile(s, [0, 20, 40, 60, 80, 100])
    bands = [{"spread": [round(float(lo), 3), round(float(hi), 3)],
              "unison_rms": round(rms(e[(s >= lo) & (s <= hi)]), 3),
              "song_average_rms": round(rms(b[(s >= lo) & (s <= hi)]), 3)} for lo, hi in zip(edges[:-1], edges[1:])]
    return {"frames": used, "unison_rms": round(rms(e), 3), "song_average_rms": round(rms(b), 3),
            "by the others' spread (fifths)": bands}


def film_test(path, bounds):
    t = read_track(path)
    arms = t["muscles"][:, :, :8].reshape(len(t["muscles"]), -1, 2, 4).astype(float)
    seen = t["shown"][:, :, None] & (np.linalg.norm(arms - REST, axis=-1) > MOVED)
    rows = {"same": [], "mirrored": [], "best per take": [], "rest pose": []}
    for a, b in zip(bounds[:-1], bounds[1:]):
        s, k = seen[a:b], arms[a:b]
        found = {}
        for mode in ("same", "mirrored"):
            g, n, _ = guess(k, s, mode == "mirrored")
            ok = s & (n >= 1)
            found[mode] = g[ok] - k[ok]
            rows[mode].append(found[mode])
        if len(found["same"]):
            best = min(found.values(), key=lambda e: np.sqrt((e ** 2).mean()) if len(e) else np.inf)
            rows["best per take"].append(best)
            rows["rest pose"].append(REST - k[s & (guess(k, s)[1] >= 1)])
    rms = lambda xs: np.sqrt((np.concatenate(xs) ** 2).mean(0)).round(3).tolist() if xs else None
    return {"arm-frames": int(sum(len(x) for x in rows["same"])), **{k: rms(v) for k, v in rows.items()}}


def main():
    report = {"channels": ["arm down-up", "arm front-back", "arm twist", "forearm stretch"],
              "concerts (free arm)": concert_test()}
    for p in map(Path, sys.argv[1:]):
        from score import cuts_for
        report[f"film: {p.stem}"] = film_test(p, cuts_for(p, read_track(p)["shown"].shape[0]))
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "unison.json").write_text(json.dumps(report, indent=1))
    print(json.dumps(report, indent=1))


if __name__ == "__main__":
    main()
