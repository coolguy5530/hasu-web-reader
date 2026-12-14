#!/usr/bin/env python3
"""How far the archive video's picture runs ahead of the choreo viewer, measured from a live's song-camera cuts.

The viewer plays everything on the archive's audio (audio.m4a), but the archive's audio runs behind its own
picture: the music by about 0.23 s and the voices a little more (alst_audio_sync.py --index). The motion follows
the voices (index.json videoOffset, live_lip_sync.py) and the timelines the music (timelineShift), so in the video
the same moment shows up earlier than in the viewer. compare_archive.py --picture-lead takes the video frame that
much earlier, so its grids line up shot for shot.

For each song with an exported song camera (index.json timelineCameras, camera/<timeline>.json) this finds the
archive's shot cuts (frame-difference peaks in a 96×54 grey copy of the video) and pairs each with the nearest
timeline camera cut within 2 s; the median pairing is how late the viewer's timelines are against the picture.
The motion is later still by the live's timelineShift (the client plays motion and timelines on one clock).

Usage (sandbox off: gcloud):
  uv run --with numpy --with pillow --with pygltflib python -I scripts/live_picture_lead.py fes-20251031 [--songs 3]
"""
from __future__ import annotations

import argparse
import statistics
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from compare_archive import BUCKET, read_json  # noqa: E402
from withmeets_tv_images import Video  # noqa: E402

W, H = 96, 54
SPAN = 200.0  # seconds of each song to measure


def archive_cuts(video: Video, t0: float, t1: float, tmp: Path) -> list[float]:
    """Video times of the archive's hard cuts in [t0, t1] (a dissolve has no single-frame peak and is skipped)."""
    segs = [s for s in video.segs if s[0] + s[1] > t0 and s[0] < t1]
    if not segs:
        return []
    clip = tmp / "clip.mp4"
    contiguous = all(a[3] + a[2] == b[3] for a, b in zip(segs, segs[1:]))  # [t, dur, bytes, offset]: one file
    body = (video.range(segs[-1][3] + segs[-1][2] - segs[0][3], segs[0][3]) if contiguous
            else b"".join(video.range(s[2], s[3]) for s in segs))
    clip.write_bytes(video.init_bytes + body)
    rate = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=r_frame_rate",
                           "-of", "csv=p=0", str(clip)], capture_output=True, text=True, check=True).stdout.strip()
    num, den = (float(x) for x in rate.split("/"))
    raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(clip), "-vf", f"scale={W}:{H},format=gray",
                          "-f", "rawvideo", "-"], capture_output=True, check=True).stdout
    f = np.frombuffer(raw, np.uint8).reshape(-1, H, W).astype(np.float32)
    d = np.abs(np.diff(f, axis=0)).mean(axis=(1, 2))
    times = segs[0][0] + (np.arange(len(d)) + 1) * den / num
    floor = max(18.0, 4 * float(np.median(d)))
    return [float(t) for t, x, xp, xn in zip(times[1:-1], d[1:-1], d[:-2], d[2:])
            if x > floor and x > 2.5 * max(xp, xn) and t0 <= t <= t1]


def camera_cuts(cam: dict, start: float) -> list[float]:
    """Video times where the viewer's song camera changes shot (timelineCamera.ts): a clip after a gap or the
    previous clip's end snaps to its own shot at its start; overlapping clips on the same rig in the same mode (and,
    looking at, the same aims) blend with no cut; any other overlap is a cross-dissolve the viewer cuts at halfway."""
    cuts, prev = [], None
    for c in cam["active"]:
        if prev is not None:
            same = (c["camera"], c.get("mode"), c.get("aim") if c.get("mode") == 1 else None) == \
                   (prev["camera"], prev.get("mode"), prev.get("aim") if prev.get("mode") == 1 else None)
            if c["start"] < prev["end"]:
                if not same:
                    cuts.append(start + (c["start"] + prev["end"]) / 2)
            elif not same or (c.get("points"), c.get("aim")) != (prev.get("points"), prev.get("aim")):
                cuts.append(start + c["start"])
        prev = c
    return cuts


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("live", help="live folder, e.g. fes-20251031")
    ap.add_argument("--songs", type=int, default=3, help="how many songs to measure (the first ones with a song camera)")
    a = ap.parse_args()
    index = read_json(f"{BUCKET}/live/{a.live}/index.json")
    cams = set(index.get("timelineCameras") or [])
    songs = [t for t in index["timelines"] if t.get("kind") == "song" and t["timeline"] in cams][: a.songs]
    if not songs:
        sys.exit(f"{a.live}: no song with a song camera (index.json timelineCameras)")
    path = index.get("video") or ""
    if "archive/hls/" not in path:
        sys.exit(f"{a.live}: index.json has no archive video")
    hls_dir = path.split("archive/hls/")[1].rsplit("/", 1)[0]
    lags = []
    with tempfile.TemporaryDirectory() as td:
        video = Video(hls_dir, Path(td))
        for song in songs:
            cam = read_json(f"{BUCKET}/live/{a.live}/camera/{song['timeline']}.json")
            ours = camera_cuts(cam, song["start"])
            if not ours:
                continue
            theirs = archive_cuts(video, song["start"] + 3, song["start"] + SPAN, Path(td))
            pairs = [min(ours, key=lambda x: abs(x - t)) - t for t in theirs]
            pairs = [p for p in pairs if abs(p) < 2.0]
            if pairs:
                print(f"{song['start']:8.1f} {song.get('titleEn') or song['timeline']}: timelines {statistics.median(pairs):+.3f} s "
                      f"late over {len(pairs)} cuts")
                lags += pairs
    if not lags:
        sys.exit("no cuts paired")
    lead = statistics.median(lags)
    shift = index.get("timelineShift", 0.0)
    print(f"picture leads the viewer's timelines by {lead:.2f} s and its motion by {lead + shift:.2f} s "
          f"(timelineShift {shift}): compare_archive.py --picture-lead {lead + shift:.2f} for poses, {lead:.2f} for cuts")


if __name__ == "__main__":
    main()
