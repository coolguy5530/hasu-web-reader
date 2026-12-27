"""The Fes×LIVE songs' motion as a training set for the motion prior (M19), on the film's clock.

    uv run --no-project --with numpy --with scipy python -I tools/motion_prior/export.py [--lives fes-20250629 ...]

Reads hasu-web-reader's exported concerts (public/assets/live/fes-*/: index.json and motion/chunk_*.bin, read-only;
common.asset_store()). Per song timeline (kind "song", Overtures left out) and per member while index.json shows her on stage, it keeps her tracked frames, cleaned as hasu-web-reader's viewer
cleans them (docs/live-viewer.md, "Tracking-restart frames" and "Gaps and teleports aren't blended"):
- tracking-restart frames (an identity body rotation) are dropped;
- a packet repeated bit for bit is the stream holding while tracking paused, not motion, and is dropped;
- a span is split where frames are more than 0.25 s apart, or where the hips move faster than 8 m/s (a teleport).
A song runs from its timeline's start to the next timeline's, or to 15 s after its last sung line in karaoke.json
where that's earlier (its outro dance kept, the bows and walking off left out). Each span of at least a second is
resampled to the film's 24000/1001 fps (PCHIP; never across a split). Songs are told apart by the timeline's songId
(the same for every version of a song), else by the label normalized; songs holding about a tenth of the frames are
held out for validation, so no song is in both halves. A run with --lives picks its own held-out songs.

Writes Local/motion-prior/dataset/: body.npy (frames x 55 body muscles, int16 x1000, HumanTrait order), root.npy
(frames x 4: common.ROOT_NAMES) and segments.json (each span's concert, song, member, start, length, split, source
rate). All of it is derived from game data and stays in Local/.
"""

import argparse
import hashlib
import json
import re
import sys
import time
import unicodedata
from pathlib import Path

import numpy as np
from scipy.interpolate import PchipInterpolator

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import CHARACTERS, FPS, LOCAL, asset_store, read_chunk, root_channels, yaw_of  # noqa: E402

RESET_TOLERANCE = 1e-4  # motion.ts dropResetFrames
MAX_GAP = 0.25  # s: about four 15 Hz frames; tracking that pauses longer is split
MAX_SPEED = 8.0  # m/s: motion.ts MAX_BLEND_SPEED
MIN_SPAN = 1.0  # s
VALIDATION = 0.1  # share of the frames whose titles are held out


OUTRO = 15.0  # s of a song kept after its last sung line


def title_key(label: str) -> str:
    """A label without a songId (the Overtures, 2510's dance battle), normalized: NFKC, lowercase, without its version
    in brackets, ALST's _YYMM suffix and anything that isn't a letter or a digit."""
    s = unicodedata.normalize("NFKC", label).lower()
    s = re.split(r"[(（]", s)[0]
    s = re.sub(r"_\d{4}$", "", s)
    return "".join(ch for ch in s if ch.isalnum())


def song_key(timeline: dict) -> str:
    return f"song {timeline['songId']}" if timeline.get("songId") is not None else title_key(timeline["label"])


def last_lines(live: Path) -> dict:
    """Each karaoke song's start (rounded to 0.1 s) -> the end of its last sung line."""
    f = live / "karaoke.json"
    if not f.exists():
        return {}
    songs = json.loads(f.read_text()).get("songs", [])
    return {round(s["start"], 1): max(l["e"] for l in s["lines"]) for s in songs if s.get("lines")}


def held_out(segments: list) -> set:
    """The titles held out: in the order of their names' hashes (fixed, but unrelated to the songs), until they hold a
    tenth of the frames."""
    frames = {}
    for s in segments:
        frames[s["key"]] = frames.get(s["key"], 0) + s["frames"]
    total, held, out = sum(frames.values()), 0, set()
    for key in sorted(frames, key=lambda k: hashlib.md5(k.encode()).hexdigest()):
        if held >= VALIDATION * total:
            break
        out.add(key)
        held += frames[key]
    return out


def member_frames(live: Path, cid: int, chunks: list) -> tuple:
    parts = [c[cid] for c in chunks if cid in c]
    if not parts:
        return None
    t, pos, rot, mus = (np.concatenate([p[i] for p in parts]) for i in range(4))
    e = RESET_TOLERANCE
    reset = (np.abs(rot[:, :3]) < e).all(1) & (np.abs(np.abs(rot[:, 3]) - 1) < e)
    keep = ~reset
    order = np.argsort(t[keep], kind="stable")
    t, pos, rot, mus = (a[keep][order] for a in (t, pos, rot, mus))
    # repeated packets (and repeated times)
    same = np.zeros(len(t), bool)
    same[1:] = (mus[1:] == mus[:-1]).all(1) & (pos[1:] == pos[:-1]).all(1) | (t[1:] <= t[:-1])
    keep = ~same
    return t[keep].astype(np.float64), pos[keep].astype(np.float64), rot[keep].astype(np.float64), mus[keep]


def visible_at(visibility: list, t: np.ndarray) -> np.ndarray:
    """LiveStage.visibleAt for each time: shown until the first change, then as the last change before t says."""
    v = np.ones(len(t), bool)
    for e in visibility:
        v[t >= e["t"]] = e["visible"]
    return v


def scale_at(costumes: list, t: float, scales: dict) -> float:
    current = costumes[0]["costume"] if costumes else None
    for c in costumes:
        if c["from"] <= t:
            current = c["costume"]
    return scales.get(current, 1.0)


def human_scale(store: Path, costume: str, cache: dict) -> float:
    if costume not in cache:
        f = store / "3d" / "costume" / costume / f"{costume}_avatar.json"
        cache[costume] = float(json.loads(f.read_text())["scale"]) if f.exists() else 1.0
    return cache[costume]


def spans(t, pos):
    """Index ranges [a, b) of contiguous tracking."""
    dt = np.diff(t)
    step = np.linalg.norm(np.diff(pos, axis=0), axis=1)
    cut = np.nonzero((dt > MAX_GAP) | (step > MAX_SPEED * dt))[0] + 1
    edges = np.r_[0, cut, len(t)]
    return [(a, b) for a, b in zip(edges[:-1], edges[1:]) if b - a >= 4 and t[b - 1] - t[a] >= MIN_SPAN]


def resample(t, pos, rot, mus, scale):
    grid = np.arange(np.ceil(t[0] * FPS), np.floor(t[-1] * FPS) + 1) / FPS
    body = PchipInterpolator(t, mus[:, :55].astype(np.float64), axis=0)(grid)
    p = PchipInterpolator(t, pos * scale, axis=0)(grid)
    yaw = PchipInterpolator(t, np.unwrap(yaw_of(rot)))(grid)
    root = root_channels(grid, p[:, [0, 2]], yaw, p[:, 1])
    return grid, np.clip(np.rint(body), -32768, 32767).astype(np.int16), root.astype(np.float32)


def export(lives: list[str]):
    store = asset_store()
    out = LOCAL / "dataset"
    out.mkdir(parents=True, exist_ok=True)
    bodies, roots, segments = [], [], []
    offset = 0
    scales = {}
    for name in lives:
        started = time.time()
        live = store / "live" / name
        index = json.loads((live / "index.json").read_text())
        timelines = index.get("timelines", [])
        sung = last_lines(live)
        windows = []
        for i, tl in enumerate(timelines):
            if tl.get("kind") != "song" or title_key(tl["label"]).startswith("overture"):
                continue
            end = timelines[i + 1]["start"] if i + 1 < len(timelines) else index["duration"]
            if round(tl["start"], 1) in sung:
                end = min(end, sung[round(tl["start"], 1)] + OUTRO)
            windows.append((tl["start"], end, tl["label"], song_key(tl)))
        chunks = [read_chunk(live / c["file"]) for c in index["chunks"]]
        kept = 0.0
        for m in index["members"]:
            cid = m["characterId"]
            frames = member_frames(live, cid, chunks)
            if frames is None:
                continue
            t, pos, rot, mus = frames
            shown = visible_at(m.get("visibility") or [], t)
            costumes = m.get("costumes") or []
            for c in costumes:
                human_scale(store, c["costume"], scales)
            for start, end, label, key in windows:
                inside = np.nonzero((t >= start) & (t < end) & shown)[0]
                if len(inside) < 4:
                    continue
                # a hidden stretch inside the window splits it like a gap does
                tt, pp, rr, mm = t[inside], pos[inside], rot[inside], mus[inside]
                for a, b in spans(tt, pp):
                    scale = scale_at(costumes, tt[a], scales)
                    grid, body, root = resample(tt[a:b], pp[a:b], rr[a:b], mm[a:b], scale)
                    if len(grid) < 2:
                        continue
                    segments.append({
                        "live": name, "song": label, "key": key, "cid": cid, "name": CHARACTERS.get(cid, m["name"]),
                        "start": round(float(grid[0]), 4), "offset": offset, "frames": len(grid),
                        "rate": round(float(1 / np.median(np.diff(tt[a:b]))), 2),
                        "twist": index.get("twistDistribution") is not False,
                        "format": index.get("format", ""),
                    })
                    bodies.append(body)
                    roots.append(root)
                    offset += len(grid)
                    kept += len(grid) / FPS
        print(f"{name}: {len(windows)} songs, {kept / 60:.1f} member-minutes kept ({time.time() - started:.0f} s)",
              flush=True)
    if not segments:
        raise SystemExit("no song spans in " + ", ".join(lives))
    validation = held_out(segments)
    for s in segments:
        s["split"] = "validation" if s["key"] in validation else "train"
    np.save(out / "body.npy", np.concatenate(bodies))
    np.save(out / "root.npy", np.concatenate(roots))
    (out / "segments.json").write_text(json.dumps(segments, ensure_ascii=False, indent=0))
    val = sorted({s["song"] for s in segments if s["split"] == "validation"})
    total = sum(s["frames"] for s in segments)
    held = sum(s["frames"] for s in segments if s["split"] == "validation")
    print(f"{len(segments)} spans, {total} frames ({total / FPS / 3600:.1f} member-hours); held out {len(val)} labels, "
          f"{held / max(total, 1):.1%} of the frames: {', '.join(val)}")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--lives", nargs="*", help="concert folders (default: every fes-*)")
    args = parser.parse_args()
    lives = args.lives or sorted(p.parent.name for p in (asset_store() / "live").glob("fes-*/index.json"))
    export(lives)


if __name__ == "__main__":
    main()
