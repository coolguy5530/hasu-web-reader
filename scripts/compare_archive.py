#!/usr/bin/env python3
"""The choreo viewer next to the archive video at the same moments: a side-by-side grid for checking a live.

For each time: the archive video's frame (archive/hls/, withmeets_tv_images.Video: the local copy, from MEGA)
on the left, the viewer's frame at the same time on the right (scripts/live_capture.mjs: headless Chrome on the deployed
site or a dev server, the stream's own camera by default), written to <out>/grid.png with each pair also
saved as <time>_video.png / <time>_viewer.png.

The viewer's clock is its audio.m4a, remuxed from the archive's HLS audio, so viewer time is video time
(With×MEETS lives were shifted onto it by alst_export.py --video-offset). --check-sync measures it instead of
assuming it: it cross-correlates 30 s of audio.m4a (the local store's, else downloaded once to
.inspect-tmp/archive-compare/<live>/) with the HLS audio at the first time (10 ms loudness envelopes, ±3 s), prints the offset and its correlation,
and takes the video frame at viewer time − offset (no offset under correlation 0.8: silence matches anywhere).

The archive's audio runs behind its own picture (the music by about 0.23 s), and the viewer follows the audio, so
the video shows each moment a little earlier: --picture-lead takes the video frame that much earlier
(scripts/live_picture_lead.py measures it per live: about 0.23 s for cuts and lighting, 0.3-0.4 s for the members'
poses, which follow the voices).

Pick the times by what you're checking: a song on the stream's camera matches shot for shot (timeline cameras,
docs/live-viewer.md); a damped shot only matches when played in from its clip start, and the viewer loads each
time cold (a seek), so a shot that eases in can sit off from the video for its first seconds.

Usage (sandbox off: Chrome and gcloud):
  uv run --with pygltflib --with numpy --with pillow python -I scripts/compare_archive.py fes-20260330 \
      --times 1615,2900 [--check-sync] [--picture-lead 0.31] [--view onair] [--site http://127.0.0.1:5173/] [--params "cast=…"] [--settle MS] [--out DIR]
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_archive_video import index_json, store, stream_of  # noqa: E402
from withmeets_tv_images import BUCKET, ROOT, Video  # noqa: E402

SITE = "https://coolguy5530.github.io/hasu-web-reader/"
CACHE = ROOT / ".inspect-tmp" / "archive-compare"
RATE = 8000  # Hz, for the audio match
ENV = 80  # samples per envelope step (10 ms)
CELL_W = 640
MIN_CORRELATION = 0.8  # below this the best lag is noise (silence, an MC pause)


def same_as_bucket(local: Path, url: str) -> bool:
    """Whether a local copy is the bucket object (its MD5: a metadata read, no download)."""
    try:
        md5 = subprocess.run(["gcloud", "storage", "objects", "describe", url, "--format=value(md5_hash)"],
                             capture_output=True, text=True, check=True).stdout.strip()
    except subprocess.CalledProcessError:
        return False
    h = hashlib.md5()
    with open(local, "rb") as f:
        while chunk := f.read(1 << 24):
            h.update(chunk)
    return base64.b64encode(h.digest()).decode() == md5


def decode(src: Path, start: float, seconds: float) -> np.ndarray:
    """Mono RATE Hz samples of src from `start` for `seconds`."""
    pcm = subprocess.run(["ffmpeg", "-loglevel", "error", "-ss", f"{max(0.0, start):.3f}", "-t", f"{seconds:.3f}",
                          "-i", str(src), "-ac", "1", "-ar", str(RATE), "-f", "s16le", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(pcm, np.int16).astype(np.float32)


def envelope(x: np.ndarray) -> np.ndarray:
    n = len(x) // ENV
    e = np.sqrt((x[: n * ENV].reshape(n, ENV) ** 2).mean(axis=1) + 1e-6)
    e = np.log(e)
    return (e - e.mean()) / (e.std() + 1e-9)


def archive_clip(audio: Video, start: float, end: float, dest: Path) -> float:
    """Write the archive audio segments covering [start, end) to dest; returns the first one's start time."""
    segs = [s for s in audio.segs if s[0] + s[1] > start and s[0] < end]
    if not segs:
        raise ValueError(f"no archive audio at {start:.1f}–{end:.1f} s")
    dest.write_bytes(audio.init_bytes + b"".join(audio.range(s[2], s[3]) for s in segs))
    return segs[0][0]


def measure_offset(live: str, hls_dir: str, t: float, tmp: Path) -> tuple[float, float]:
    """(viewer time − video time of the same sound, correlation) around t."""
    local = store() / "live" / live / "audio.m4a"  # the local store's copy if it's the bucket's, else one cached once
    if not local.is_file() or not same_as_bucket(local, f"{BUCKET}/live/{live}/audio.m4a"):
        local = CACHE / live / "audio.m4a"
    if not local.exists():
        local.parent.mkdir(parents=True, exist_ok=True)
        print(f"downloading {live}/audio.m4a (once) …", flush=True)
        subprocess.run(["gcloud", "storage", "cp", f"{BUCKET}/live/{live}/audio.m4a", str(local)], check=True,
                       capture_output=True)
    span, slack = 30.0, 3.0
    start = max(slack, t - span / 2)
    clip = tmp / "archive_audio.mp4"
    first = archive_clip(Video(hls_dir, tmp, audio=True), start - slack, start + span + slack, clip)
    video = envelope(decode(clip, start - slack - first, span + 2 * slack))
    viewer = envelope(decode(local, start, span))
    if len(viewer) < 100 or len(video) < len(viewer):
        raise ValueError("not enough audio to compare")
    best, lag = -2.0, 0
    for k in range(len(video) - len(viewer) + 1):
        w = video[k : k + len(viewer)]
        c = float(np.dot(w - w.mean(), viewer) / (len(viewer) * (w.std() + 1e-9)))
        if c > best:
            best, lag = c, k
    # viewer[0] (viewer time `start`) sounds at video time start − slack + lag steps
    return start - (start - slack + lag * ENV / RATE), best


def js_number(t: float) -> str:
    """t as JavaScript prints it (live_capture.mjs names its files that way)."""
    return str(int(t)) if t.is_integer() else repr(t)


def label(im: Image.Image, text: str) -> Image.Image:
    d = ImageDraw.Draw(im)
    try:
        font = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial Bold.ttf", 22)
    except OSError:
        font = ImageFont.load_default()
    d.rectangle((0, 0, d.textlength(text, font=font) + 16, 32), fill=(0, 0, 0))
    d.text((8, 4), text, fill=(255, 255, 255), font=font)
    return im


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("live", help="live folder, e.g. fes-20260330")
    ap.add_argument("--times", required=True, help="viewer seconds, comma-separated")
    ap.add_argument("--view", default="onair", help="camera: onair (the stream's), front, back, left, right, top, arena, stand")
    ap.add_argument("--site", default=SITE, help="viewer base URL (a dev server to check a branch)")
    ap.add_argument("--params", default="", help="extra query, e.g. cast=…")
    ap.add_argument("--out", type=Path, default=None)
    ap.add_argument("--picture-lead", type=float, default=0.0,
                    help="seconds the archive's picture runs ahead of the viewer (live_picture_lead.py): the video frame is "
                         "taken that much earlier")
    ap.add_argument("--settle", type=int, default=None,
                    help="ms each viewer frame settles before its capture (live_capture.mjs's, default 3000)")
    ap.add_argument("--check-sync", action="store_true",
                    help="measure viewer − video time from the audio (downloads the live's audio.m4a once)")
    a = ap.parse_args()
    times = [float(x) for x in a.times.split(",") if x]
    out = a.out or Path(tempfile.mkdtemp(prefix=f"compare-{a.live}-"))
    out.mkdir(parents=True, exist_ok=True)

    index = index_json(a.live)
    if index is None:
        sys.exit(f"{a.live}: no index.json in the bucket")
    hls_dir = stream_of(index)
    if hls_dir is None:
        sys.exit(f"{a.live}: index.json has no archive video")

    with tempfile.TemporaryDirectory() as tmp_name:
        tmp = Path(tmp_name)
        offset = 0.0
        if a.check_sync:
            measured, corr = measure_offset(a.live, hls_dir, times[0], tmp)
            if corr >= MIN_CORRELATION:
                offset = measured
                print(f"audio: viewer − video = {offset:+.3f} s at {times[0]:.0f} s (correlation {corr:.2f})")
            else:
                print(f"audio: no clear match at {times[0]:.0f} s (correlation {corr:.2f}; best {measured:+.3f} s): "
                      "taking viewer time = video time. Check at a time with music or speech.")
        video = Video(hls_dir, tmp)
        frames = []
        for t in times:
            f = video.native_frame(t - offset - a.picture_lead)
            if f is None:
                sys.exit(f"no video frame at {t - offset - a.picture_lead:.2f} s")
            frames.append(f)
        portrait = frames[0].height > frames[0].width
        w, h = (720, 1280) if portrait else (1280, 720)

        query = f"live={a.live}&view={a.view}" + (f"&{a.params}" if a.params else "")
        url = f"{a.site.rstrip('/')}/live.html?{query}"
        cap = tmp / "viewer"
        r = subprocess.run(["node", str(ROOT / "scripts" / "live_capture.mjs"), "--url", url, "--times", ",".join(map(js_number, times)),
                            "--out", str(cap), "--width", str(w), "--height", str(h)]
                           + (["--settle", str(a.settle)] if a.settle is not None else []), text=True, stdout=subprocess.DEVNULL)
        if r.returncode:
            sys.exit("capture failed")

        cw = CELL_W if not portrait else CELL_W // 2
        ch = round(cw * h / w)
        grid = Image.new("RGB", (cw * 2, ch * len(times)), (0, 0, 0))
        for i, (t, f) in enumerate(zip(times, frames)):
            ours = Image.open(cap / f"{js_number(t)}.png").convert("RGB")
            f.save(out / f"{js_number(t)}_video.png")
            ours.save(out / f"{js_number(t)}_viewer.png")
            grid.paste(label(f.resize((cw, ch)), f"archive {t - offset:.2f} s"), (0, i * ch))
            grid.paste(label(ours.resize((cw, ch)), f"viewer {t:.2f} s"), (cw, i * ch))
        grid.save(out / "grid.png")
        print(out / "grid.png")


if __name__ == "__main__":
    main()
