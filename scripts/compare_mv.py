#!/usr/bin/env python3
"""The Project Sekai MV player next to the official MV video at the same moments: a side-by-side grid for checking an MV.

compare_archive.py's counterpart for `live.html?mv=<id>` (src/mv/, docs/pjsk-mv.md). For each timeline time: the
official video's frame on the left, the player's frame at the same moment on the right (scripts/mv_frames.mjs: headless
Chrome on a dev server, the MV's own camera), written to <out>/grid.png, each pair also saved as <t>_official.png /
<t>_ours.png, and the run's numbers to <out>/info.json.

The official videos are the YouTube uploads the user downloaded into the main checkout's .inspect-tmp/pjsk-mv/official/
(<id>_<youtube id>.mp4, listed in videos.tsv); they aren't game data from the dump, only the reference picture.

The video doesn't start at the timeline's 0 s (the uploads cut the lead-in: video time = timeline time + offset, about
−10 to 0 s), so the offset is measured from the audio, as compare_archive.py --check-sync does (its 10 ms loudness
envelopes): each of the MV's vocals (vocal/<ab>.m4a; the timeline's 0 s is the audio's 0 s, docs/pjsk-mv.md "Audio")
against the video's first 300 s, first over the whole song (lags of ±30 s), then in six 20 s windows through it (±0.5
s around that, the peak interpolated between steps). Every vocal of an MV shares its backing track, so the whole-song
match can't tell them apart (0.92–0.99 for all of them); the windows can: the vocal with the best mean window
correlation is the one the video plays (usually the `sekai` one; 0.85–0.99, the next best 0.03–0.28 lower in the 21
MVs with several, 2026-12-20), and the player is rendered with it (it picks the default cast from its singers). A line
through the windows' offsets gives offset(t) = a + b·t: most uploads run about 62 ms a minute (0.1 %) slow against the
game's audio (2026-12-20: 19 of 24 checked; MVs 0423, 0431, 0450, 0473 and 0474 don't), 0.1 s by the end of a song, so
each frame is taken at its own offset. Under correlation 0.6 --offset is used instead, or the script stops. --vocal
forces a vocal, --offset skips the measurement, and without --times or --auto it only prints the measurement.

The player's frames are stepped from --preroll seconds before each time (the cloth settles), so a time just after a
camera cut is drawn as playback draws it. The official frame is the video's frame shown at video time(t). Whether the
uploads' pictures lead their audio, as the Fes×LIVE archive's do, isn't measured: in 0450 (no drift) a cut the video
makes between timeline 38.7 and 38.8 s the player makes between 38.8 and 38.9 s (2026-12-20); --picture-lead takes the
video frame that much earlier.

Pick the times by what you're checking (props and instruments, hands near faces, a lighting change, a cut); --auto N
spreads N times over the part of the song both have.

Usage (sandbox off: Chrome; a dev server of this checkout on --site, VITE_ASSET_BASE_URL= npx vite --port 5330):
  uv run --with pygltflib --with numpy --with pillow python -I scripts/compare_mv.py 0474 \
      (--times 30,41.5,77 | --auto 6) [--vocal <ab>|sekai] [--offset -7.0] [--site http://127.0.0.1:5330/] \
      [--params "cast=…"] [--size 1280x720] [--preroll 0.5] [--picture-lead 0] [--eval JS] [--out DIR]
"""
from __future__ import annotations

import argparse
import csv
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from compare_archive import ENV, RATE, decode, envelope, js_number, label  # noqa: E402
from fetch_archive_video import main_checkout, store  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OFFICIAL = main_checkout() / ".inspect-tmp" / "pjsk-mv" / "official"
OUT = main_checkout() / ".inspect-tmp" / "mv-compare"
SITE = "http://127.0.0.1:5330/"
CELL_W = 640
MIN_CORRELATION = 0.6  # the windows' mean: the video's own vocal 0.85–0.95, another singer's 0.05–0.2 lower
MAX_LAG = 30.0  # s
VIDEO_SPAN = 300.0  # s of the video's audio to search
WINDOW, WINDOWS = 20.0, 6  # s each, how many: the local offsets the vocal is picked by and the drift is fitted to


def official_video(mv: str) -> Path | None:
    """The official video of an MV: videos.tsv's entry, else <id>_*.mp4."""
    tsv = OFFICIAL / "videos.tsv"
    if tsv.is_file():
        with open(tsv, newline="") as f:
            for row in csv.DictReader(f, delimiter="\t"):
                if row.get("mv") == mv and (OFFICIAL / row["file"]).is_file():
                    return OFFICIAL / row["file"]
    hits = sorted(OFFICIAL.glob(f"{mv}_*.mp4"))
    return hits[0] if hits else None


def duration(path: Path) -> float:
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                         capture_output=True, text=True, check=True).stdout
    return float(out.strip())


def envelope_lag(video: np.ndarray, vocal: np.ndarray) -> tuple[float, float]:
    """(offset s, correlation): video time = timeline time + offset, Pearson over the overlap at each lag."""
    steps = RATE // ENV  # envelope steps per second
    best, lag = -2.0, 0
    for k in range(-int(MAX_LAG * steps), int(MAX_LAG * steps) + 1):
        # video[i + k] against vocal[i]: video time = vocal time + k steps
        x, y = (video[k:], vocal) if k >= 0 else (video, vocal[-k:])
        n = min(len(x), len(y))
        if n < 20 * steps:
            continue
        x, y = x[:n], y[:n]
        c = float(np.dot(x - x.mean(), y - y.mean()) / (n * x.std() * y.std() + 1e-9))
        if c > best:
            best, lag = c, k
    return lag / steps, best


def local_lags(video: np.ndarray, vocal: np.ndarray, offset: float, lo: float, hi: float) -> list[tuple[float, float, float]]:
    """(timeline time, offset, correlation) of WINDOWS windows of WINDOW s between lo and hi, each searched ±0.5 s around
    `offset` and interpolated between envelope steps (a parabola through the peak)."""
    steps, slack, n = RATE // ENV, 50, int(WINDOW * RATE // ENV)
    out = []
    for at in np.linspace(lo, max(lo, hi - WINDOW), WINDOWS):
        a = int(at * steps)
        y = vocal[a: a + n]
        if len(y) < n:
            continue
        y = y - y.mean()
        cs = np.full(2 * slack + 1, -2.0)
        for i, k in enumerate(range(-slack, slack + 1)):
            s = a + round(offset * steps) + k
            x = video[s: s + n] if s >= 0 else video[:0]
            if len(x) == n:
                cs[i] = float(np.dot(x - x.mean(), y) / (n * x.std() * y.std() + 1e-9))
        i = int(np.argmax(cs))
        d = 0.0
        if 0 < i < len(cs) - 1 and cs[i - 1] > -2 and cs[i + 1] > -2:
            den = cs[i - 1] - 2 * cs[i] + cs[i + 1]
            d = 0.5 * (cs[i - 1] - cs[i + 1]) / den if den else 0.0
        out.append((float(at + WINDOW / 2), round(offset * steps) / steps + (i - slack + d) / steps, float(cs[i])))
    return out


def measure_offset(video_path: Path, vocals: list[tuple[str, Path]], filler: float) -> list[dict]:
    """For each vocal, best first: its whole-song offset and correlation, the local windows', and a line
    offset(t) = a + b·t through the windows (the older uploads run about 0.07 % fast against the game's audio)."""
    video = envelope(decode(video_path, 0, VIDEO_SPAN))
    out = []
    for ab, path in vocals:
        vocal = envelope(decode(path, 0, VIDEO_SPAN))
        off, c = envelope_lag(video, vocal)
        lo = max(filler, -off, 0.0) + 1.0
        hi = min(len(vocal), len(video) - off * RATE / ENV) * ENV / RATE - 1.0
        wins = local_lags(video, vocal, off, lo, hi)
        good = [w for w in wins if w[2] >= 0.5]
        if len(good) >= 2:
            b, a = np.polyfit([w[0] for w in good], [w[1] for w in good], 1, w=[w[2] for w in good])
        else:
            a, b = (good[0][1] if good else off), 0.0
        score = float(np.mean([w[2] for w in wins])) if wins else c
        out.append({"vocal": ab, "whole": (off, c), "windows": wins, "a": float(a), "b": float(b), "score": score})
    return sorted(out, key=lambda r: -r["score"])


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("mv", help="MV id, e.g. 474 or 0474")
    ap.add_argument("--times", default="", help="timeline seconds, comma-separated")
    ap.add_argument("--auto", type=int, default=0, help="pick N times spread over the song (without --times)")
    ap.add_argument("--vocal", default=None, help="the vocal's assetbundle name or type (skips trying each)")
    ap.add_argument("--offset", type=float, default=None,
                    help="video time − timeline time, s: used as given (no measurement), or as the fallback with --measure")
    ap.add_argument("--measure", action="store_true", help="measure even with --offset (which becomes the fallback)")
    ap.add_argument("--site", default=SITE, help="player base URL (a dev server of this checkout)")
    ap.add_argument("--params", default="", help="extra query, e.g. cast=…")
    ap.add_argument("--size", default="1280x720", help="the player's stage size, WxH")
    ap.add_argument("--preroll", type=float, default=0.5, help="seconds stepped before each time (cloth)")
    ap.add_argument("--eval", default="", help="JavaScript run in the page before the frames, e.g. "
                    "'window.__mvStage.showPost = false' (an ablation; pair it with --out)")
    ap.add_argument("--picture-lead", type=float, default=0.0,
                    help="seconds the video's picture runs ahead of its audio (compare_archive.py's): its frame is taken that much earlier")
    ap.add_argument("--video", type=Path, default=None, help="the official video (default: found by id)")
    ap.add_argument("--out", type=Path, default=None, help=f"default {OUT}/<id>/")
    a = ap.parse_args()
    mv = a.mv.zfill(4)
    folder = store() / "pjsk" / "mv" / mv
    meta = json.loads((folder / "mv.json").read_text())
    video_path = a.video or official_video(mv)
    if video_path is None:
        sys.exit(f"MV {mv}: no official video in {OFFICIAL}")
    vdur = duration(video_path)

    vocals = [(v["assetbundleName"], folder / "vocal" / f"{v['assetbundleName']}.m4a") for v in meta["vocals"]]
    vocals = [(ab, p) for ab, p in vocals if p.is_file()]
    if a.vocal:
        vocals = [(v["assetbundleName"], folder / "vocal" / f"{v['assetbundleName']}.m4a") for v in meta["vocals"]
                  if a.vocal in (v["assetbundleName"], v["type"])]
        if not vocals:
            sys.exit(f"MV {mv} has no vocal {a.vocal}: {', '.join(v['type'] + ':' + v['assetbundleName'] for v in meta['vocals'])}")
    types = {v["assetbundleName"]: v["type"] for v in meta["vocals"]}

    vocal, corr, tried = (vocals[0][0] if vocals else None), None, []
    drift = 0.0  # offset(t) = offset + drift·t
    if a.offset is not None and not a.measure:
        offset = a.offset
        print(f"offset {offset:+.3f} s (given)")
    else:
        if not vocals:
            sys.exit(f"MV {mv}: no vocal audio in {folder / 'vocal'}; give --offset")
        tried = measure_offset(video_path, vocals, meta.get("fillerSec") or 0.0)
        for r in tried:
            print(f"  {r['vocal']} ({types[r['vocal']]}): video = timeline {r['a'] + r['b'] * 60:+.3f} s at 60 s, "
                  f"windows' correlation {r['score']:.3f} (whole song {r['whole'][0]:+.2f} s, {r['whole'][1]:.3f})")
        best = tried[0]
        vocal, corr = best["vocal"], best["score"]
        if len(tried) > 1 and best["score"] - tried[1]["score"] < 0.02:
            print(f"note: {tried[1]['vocal']} matches almost as well; if the singers look wrong, try --vocal {tried[1]['vocal']}")
        if corr >= MIN_CORRELATION:
            offset, drift = best["a"], best["b"]
            print(f"offset {offset + drift * 30:+.3f} s at 30 s, drift {drift * 60000:+.0f} ms a minute "
                  f"(vocal {vocal}, {types[vocal]}; correlation {corr:.2f})")
        elif a.offset is not None:
            offset = a.offset
            print(f"no clear audio match (best {vocal} at correlation {corr:.2f}): taking --offset {offset:+.3f} s")
        else:
            sys.exit(f"no clear audio match (best {vocal}: {best['whole'][0]:+.2f} s at correlation {corr:.2f}); give --offset")

    def video_time(t: float) -> float:
        return t + offset + drift * t - a.picture_lead

    # the span both have: from the song's start (or the video's) to the end of the shorter
    lo = max(meta.get("fillerSec") or 0.0, -offset, 0.0)
    hi = min(meta["duration"], (vdur - offset) / (1 + drift)) - 1.0
    if a.times:
        times = [float(x) for x in a.times.split(",") if x]
    elif a.auto:
        times = [round(lo + (hi - lo) * (i + 0.5) / a.auto, 1) for i in range(a.auto)]
    else:
        return  # the offset only
    skipped = [t for t in times if not (0 <= video_time(t) < vdur)]
    times = [t for t in times if t not in skipped]
    if skipped:
        print(f"not in the video: {', '.join(map(js_number, skipped))}")
    if not times:
        sys.exit("no times left")

    out = a.out or OUT / mv
    out.mkdir(parents=True, exist_ok=True)
    w, h = (int(x) for x in a.size.split("x"))
    query = f"mv={mv}" + (f"&vocal={vocal}" if vocal else "") + (f"&{a.params}" if a.params else "")
    url = f"{a.site.rstrip('/')}/live.html?{query}"
    with tempfile.TemporaryDirectory() as tmp_name:
        cap = Path(tmp_name)
        r = subprocess.run(["node", str(ROOT / "scripts" / "mv_frames.mjs"), "--url", url, "--times", ",".join(map(js_number, times)),
                            "--out", str(cap), "--width", str(w), "--height", str(h), "--preroll", str(a.preroll)] + (["--eval", a.eval] if a.eval else []),
                           text=True, capture_output=True)
        if r.returncode:
            sys.exit(f"capture failed:\n{r.stdout}{r.stderr}")
        lines = [ln for ln in r.stdout.splitlines() if ln.strip()]
        for ln in lines[:-1]:
            print(ln)
        page = json.loads(lines[-1]) if lines else {}

        ch = round(CELL_W * h / w)
        grid = Image.new("RGB", (CELL_W * 2, ch * len(times)), (0, 0, 0))
        for i, t in enumerate(times):
            vt = video_time(t)
            frame = out / f"{js_number(t)}_official.png"
            # the frame on screen at vt (accurate seek; bounded output)
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{vt:.3f}", "-i", str(video_path), "-frames:v", "1",
                            "-fs", "20M", str(frame)], check=True)
            ours = Image.open(cap / f"{js_number(t)}.png").convert("RGB")
            ours.save(out / f"{js_number(t)}_ours.png")
            off_im = Image.open(frame).convert("RGB")
            grid.paste(label(off_im.resize((CELL_W, ch)), f"official {vt:.2f} s"), (0, i * ch))
            grid.paste(label(ours.resize((CELL_W, ch)), f"ours {t:.2f} s"), (CELL_W, i * ch))
    grid.save(out / "grid.png")
    (out / "info.json").write_text(json.dumps({
        "mv": mv, "title": meta.get("title"), "video": video_path.name, "offset": round(offset, 4),
        "driftMsPerMin": round(drift * 60000, 1), "correlation": None if corr is None else round(corr, 3),
        "vocal": vocal, "vocalType": types.get(vocal),
        "tried": [{"vocal": r["vocal"], "offsetAt60": round(r["a"] + r["b"] * 60, 3), "correlation": round(r["score"], 3),
                   "windows": [[round(x, 3) for x in w] for w in r["windows"]]} for r in tried],
        "eval": a.eval or None, "pictureLead": a.picture_lead, "times": times, "videoTimes": [round(video_time(t), 3) for t in times], "page": page,
    }, ensure_ascii=False, indent=1))
    print(out / "grid.png")


if __name__ == "__main__":
    main()
