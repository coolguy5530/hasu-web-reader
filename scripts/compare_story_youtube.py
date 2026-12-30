#!/usr/bin/env python3
"""The story reader next to the official YouTube recordings at the same lines: a side-by-side grid for checking a part.

The channel's 活動記録/ストーリー playlists (103期, 104期, 105期; PLAYLISTS below) hold one video per episode, every part
back to back (some with that month's Fes×LIVE after it). A reader slug (`105-ep4-part3`) maps to its episode's video
by the playlist titles (`105期 … 第4話`). The video is downloaded once into the local store
(`public/assets/archive/youtube/<videoId>/`: audio.m4a, video.mp4 at 720p) and reused.

Where the part sits in the video, and each line in it, comes from the audio: the part's voice clips (the local store's
story/voice/, placed at each turn's timestampSec like the reader plays them) make a voice-only track, whose loudness
envelope (10 ms) is cross-correlated with the video's: first over the whole video (the part's start), then ±WINDOW s
around each requested line, searched ±SEARCH s around that (the game's pacing drifts from the reader's turn times). Each
line prints its offset and correlation; below MIN_CORRELATION it's interpolated from the confident lines around it.

For each line the reader (scripts/story_capture.mjs: headless Chrome, the line before then Next, the canvas only) is
captured --delay s after the line's voice starts (its stage in), and the video frame at the
line's video time + the same delay. Written to
<out>/grid.png (video left, reader right) with each pair as L<line>_video.png / L<line>_reader.png.

Usage (sandbox off: yt-dlp and Chrome):
  uv run --with numpy --with pillow --with yt-dlp python -I scripts/compare_story_youtube.py 105-ep4-part3 \
      --lines 3,20,45 [--delay 1.5] [--site http://127.0.0.1:5173/] [--params "cast=…"] [--scale 1] [--out DIR]
The reader is captured at device pixel ratio 2 (a phone's or Retina canvas) unless --scale says otherwise; at 1 its
edges alias where the recordings are smooth (docs/dev-environment.md).
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_archive_video import ROOT, main_checkout, store  # noqa: E402

SITE = "https://coolguy5530.github.io/hasu-web-reader/"
# 蓮ノ空女学院スクールアイドルクラブ公式チャンネル: 活動記録/ストーリー, one playlist per year
PLAYLISTS = {
    "103": "PLu7E7HFun3xCX6AvSplb_5pF0_wxTR6sO",
    "104": "PLu7E7HFun3xCf-eqVxl5PlCyv7sQj_vJu",
    "105": "PLu7E7HFun3xA8vQ1anyWqpIywiUrJbzfr",
}
RATE = 8000  # Hz, for the audio match
ENV = 80  # samples per envelope step (10 ms)
STEP = ENV / RATE
WINDOW = 20.0  # s of the part's voice track around a line
SEARCH = 6.0  # s either side of the nearest chunk's offset that a line's match may drift
CHUNK = 40.0  # s per piece of the part's voice track when placing the part
AGREE = 3.0  # s: chunks whose offsets lie this close agree
MIN_CORRELATION = 0.5
MIN_AGREEMENT = 0.5  # share of the part's chunks that must agree: below it the part isn't in this video
CELL_W = 640


def youtube_store() -> Path:
    return store() / "archive" / "youtube"


def yt_dlp(*args: str) -> str:
    return subprocess.run([sys.executable, "-m", "yt_dlp", *args], capture_output=True, text=True, check=True).stdout


def playlist(year: str) -> list[dict]:
    """The year's playlist entries (id, title, duration), listed once into the store."""
    path = youtube_store() / "playlists" / f"{PLAYLISTS[year]}.json"
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(yt_dlp("--flat-playlist", "-J", f"https://www.youtube.com/playlist?list={PLAYLISTS[year]}"))
    return json.loads(path.read_text())["entries"]


def episode_of(slug: str) -> tuple[str, int, dict]:
    """(year, episode number, series entry) for a reader slug, from public/data/story_index.json."""
    index = json.loads((ROOT / "public" / "data" / "story_index.json").read_text())
    for series in index["series"]:
        if any(p.get("slug") == slug for p in series.get("parts", [])):
            year = re.match(r"(\d{3})", series.get("yearText", "") or "")
            ep = re.search(r"第(\d+)話", series.get("title", ""))
            if year and ep:
                return year.group(1), int(ep.group(1)), series
            break
    sys.exit(f"{slug}: not a numbered 103-105 episode in story_index.json")


def videos_for(year: str, episode: int) -> list[dict]:
    """The playlist entries titled with the episode (`第<n>話`, the year anywhere: 103期's 第14話 video names the year
    after it), longest first; not the YouTube-only ending or a watch party with no archive."""
    if year not in PLAYLISTS:
        sys.exit(f"no YouTube playlist for {year}期")
    found = [e for e in playlist(year)
             if re.search(rf"第{episode}話", e.get("title") or "") and not re.search(r"エンディング|アーカイブなし", e["title"])]
    if not found:
        sys.exit(f"{year}期 第{episode}話: no video in playlist {PLAYLISTS[year]}")
    return sorted(found, key=lambda e: -(e.get("duration") or 0))


def download(video_id: str, what: str) -> Path:
    """audio.m4a or video.mp4 (720p H.264) of a video, downloaded once into the store."""
    folder = youtube_store() / video_id
    path = folder / what
    if not path.exists():
        folder.mkdir(parents=True, exist_ok=True)
        fmt = "ba[ext=m4a]" if what == "audio.m4a" else "bv*[height<=720][vcodec^=avc1][ext=mp4]"
        print(f"downloading {video_id} {what} (once) …", flush=True)
        yt_dlp("-q", "--no-progress", "-f", fmt, "-o", str(path), f"https://www.youtube.com/watch?v={video_id}")
    return path


def decode(src: Path, start: float = 0.0, seconds: float | None = None) -> np.ndarray:
    """Mono RATE Hz samples of src."""
    cmd = ["ffmpeg", "-loglevel", "error", "-ss", f"{max(0.0, start):.3f}"]
    if seconds is not None:
        cmd += ["-t", f"{seconds:.3f}"]
    pcm = subprocess.run(cmd + ["-i", str(src), "-ac", "1", "-ar", str(RATE), "-f", "s16le", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(pcm, np.int16).astype(np.float32)


def envelope(x: np.ndarray) -> np.ndarray:
    """10 ms loudness, log with a floor (a voice-only track is silent between lines; the video has music there)."""
    n = len(x) // ENV
    rms = np.sqrt((x[: n * ENV].reshape(n, ENV) ** 2).mean(axis=1))
    return np.log(rms + 30.0)


def video_envelope(audio: Path) -> np.ndarray:
    cache = audio.with_name("envelope_10ms.npy")
    if cache.exists() and cache.stat().st_mtime >= audio.stat().st_mtime:
        return np.load(cache)
    env = envelope(decode(audio))
    np.save(cache, env)
    return env


def signer() -> str | None:
    """The asset signer's URL (VITE_ASSET_BASE_URL, from the environment or the main checkout's .env.local)."""
    if url := os.environ.get("VITE_ASSET_BASE_URL"):
        return url.rstrip("/")
    env = main_checkout() / ".env.local"
    if env.exists():
        for line in env.read_text().splitlines():
            if line.startswith("VITE_ASSET_BASE_URL="):
                return line.split("=", 1)[1].strip().rstrip("/") or None
    return None


def fetch_voice(name: str, dest: Path) -> bool:
    """A voice clip the local store lacks, from the signer (as a localhost page asks for it), saved at its store path."""
    base = signer()
    if not base:
        return False
    # a Mozilla/ user agent: R2's domain blocks clients without one (docs/asset-server.md, "Cloudflare R2"), and the
    # signer's redirect goes there in r2 mode
    req = urllib.request.Request(f"{base}/story/voice/{urllib.request.quote(name)}",
                                 headers={"Origin": "http://localhost:5173", "User-Agent": "Mozilla/5.0 (compatible; hasu-web-reader tools)"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            data = r.read()
    except OSError:
        return False
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(".part")
    tmp.write_bytes(data)
    tmp.rename(dest)
    return True


def voice_track(scenario: dict) -> np.ndarray:
    """The part's voices at the reader's turn times (timestampSec), mono RATE Hz."""
    total = float(scenario["totalDurationSec"]) + 10
    track = np.zeros(int(total * RATE), np.float32)
    voices = store() / "story" / "voice"
    missing = 0
    for t in scenario["turns"]:
        url = t.get("voiceUrl")
        if not url:
            continue
        path = voices / Path(url).name
        if not path.exists() and not fetch_voice(path.name, path):
            missing += 1
            continue
        start = float(t.get("voiceStartSec") or 0.0)
        end = t.get("voiceEndSec")
        clip = decode(path, start, None if end is None else float(end) - start)
        i = int(float(t["timestampSec"]) * RATE)
        n = min(len(clip), len(track) - i)
        if n > 0:
            track[i : i + n] += clip[:n]
    if missing:
        print(f"  {missing} voice clips neither in the local store (story/voice/) nor from the signer: left out")
    return track


def best_lag(video: np.ndarray, ref: np.ndarray, lo: int, hi: int) -> tuple[int, float]:
    """The lag k in [lo, hi] maximizing the normalized correlation of video[k : k + len(ref)] with ref."""
    lo, hi = max(0, lo), min(len(video) - len(ref), hi)
    if hi < lo:
        return 0, -1.0
    # float64: the running sums below reach ~1e7 over a long video, and float32 loses the variance (~0.1) in them
    seg = video[lo : hi + len(ref)].astype(np.float64)
    r = ref.astype(np.float64) - ref.mean()
    n = len(r)
    if r.std() < 0.05:  # no voice in this stretch: nothing to match
        return lo, -1.0
    size = 1 << int(np.ceil(np.log2(len(seg) + n)))
    corr = np.fft.irfft(np.fft.rfft(seg, size) * np.conj(np.fft.rfft(r, size)), size)[: hi - lo + 1]
    c1 = np.concatenate([[0.0], np.cumsum(seg)])
    c2 = np.concatenate([[0.0], np.cumsum(seg * seg)])
    s1 = c1[n : n + hi - lo + 1] - c1[: hi - lo + 1]
    s2 = c2[n : n + hi - lo + 1] - c2[: hi - lo + 1]
    std = np.sqrt(np.maximum(s2 / n - (s1 / n) ** 2, 0.0))
    c = corr / (n * np.maximum(std, 1e-9) * r.std())
    c[std < 0.02] = -1.0  # digital silence in the video: its envelope sits flat at the floor
    k = int(np.argmax(c))
    return lo + k, float(c[k])


def align(scenario: dict, audio: Path, lines: list[int]) -> tuple[float, float, dict[int, tuple[float, float]]]:
    """(part offset, share of chunks agreeing, {line: (offset, correlation)}): video time = reader time + offset.

    The part's voice track in CHUNK s pieces, each searched over the whole video: the offset with the most support
    (the summed correlation of the chunks within AGREE s of it) places the part. A whole-part match smears: the game's pacing drifts from the reader's turn
    times (2.4 s over 105-ep4-part3's 12 minutes). Each line is then matched ±WINDOW s around it, searched ±SEARCH s
    around the agreeing chunks' offset nearest it; one under MIN_CORRELATION takes its confident neighbours' offsets,
    interpolated (within a part the drift reaches 5 s: 104-ep2-part6 +3239.2 s at line 2, +3244.5 s at line 30).
    """
    video = video_envelope(audio)
    ref = envelope(voice_track(scenario))
    chunk = int(CHUNK / STEP)
    found = []  # (reader time of the chunk's middle, offset, correlation)
    for a in range(0, max(1, len(ref) - chunk // 2), chunk):
        k, c = best_lag(video, ref[a : a + chunk], 0, len(video))
        if c > 0:
            found.append(((a + chunk / 2) * STEP, (k - a) * STEP, c))
    if not found:
        sys.exit("no voice to match in this part")
    # each chunk's support: the summed correlation of the chunks within AGREE s of it; the part goes where it's highest
    support = [sum(c2 for _, o2, c2 in found if abs(o2 - o) < AGREE) for _, o, _ in found]
    best = found[int(np.argmax(support))][1]
    agreeing = [(t, o) for t, o, _ in found if abs(o - best) < AGREE]
    part = float(np.median([o for _, o in agreeing]))
    # every line, so a requested line that matches poorly takes its confident neighbours' offsets (interpolated)
    turns = {t["lineNumber"]: float(t["timestampSec"]) for t in scenario["turns"]}
    matched = {}
    for line, ts in turns.items():
        near = min(agreeing, key=lambda x: abs(x[0] - ts))[1]
        a = max(0, int((ts - WINDOW) / STEP))
        b = min(len(ref), int((ts + WINDOW) / STEP))
        center = int(near / STEP) + a
        k, c = best_lag(video, ref[a:b], center - int(SEARCH / STEP), center + int(SEARCH / STEP))
        matched[line] = ((k - a) * STEP, c)
    sure = sorted((turns[n], o) for n, (o, c) in matched.items() if c >= MIN_CORRELATION)
    out = {}
    for line in lines:
        o, c = matched[line]
        if c < MIN_CORRELATION:
            o = float(np.interp(turns[line], [t for t, _ in sure], [x for _, x in sure])) if sure else part
        out[line] = (o, c)
    return part, len(agreeing) / len(found), out


def video_frame(video: Path, t: float, dest: Path) -> Image.Image:
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-ss", f"{t:.3f}", "-i", str(video), "-frames:v", "1", str(dest)],
                   check=True)
    return Image.open(dest).convert("RGB")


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
    ap.add_argument("slug", help="reader part, e.g. 105-ep4-part3")
    ap.add_argument("--lines", required=True, help="line numbers, comma-separated")
    ap.add_argument("--delay", type=float, default=1.5, help="seconds after the line starts to take both frames")
    ap.add_argument("--site", default=SITE, help="reader base URL (a dev server to check a branch)")
    ap.add_argument("--params", default="", help="extra query, e.g. cast=…")
    ap.add_argument("--scale", type=float, default=2, help="device pixel ratio for the reader (2: a phone's or Retina canvas; 1 aliases)")
    ap.add_argument("--out", type=Path, default=None)
    ap.add_argument("--sync-only", action="store_true", help="measure the offsets, no frames")
    a = ap.parse_args()
    lines = [int(x) for x in a.lines.split(",") if x]

    year, episode, series = episode_of(a.slug)
    scenario = json.loads((ROOT / "public" / "data" / "scenarios" / f"{a.slug}.json").read_text())
    known = {t["lineNumber"] for t in scenario["turns"]}
    if bad := [n for n in lines if n not in known]:
        sys.exit(f"{a.slug} has no line {bad}")

    # the episode's videos, longest first, until one holds the part (105期 第7話's interlude-only upload doesn't)
    for entry in videos_for(year, episode):
        print(f"{a.slug}: {entry['title']} (https://www.youtube.com/watch?v={entry['id']})")
        part, share, offsets = align(scenario, download(entry["id"], "audio.m4a"), lines)
        print(f"audio: video = reader {part:+.2f} s for the part ({share:.0%} of its {CHUNK:g} s chunks agree)")
        if share >= MIN_AGREEMENT:
            break
        print(f"  under {MIN_AGREEMENT:.0%}: the part isn't in this video")
    else:
        sys.exit(f"{a.slug}: in none of the episode's videos")
    times = {}
    for line in lines:
        off, c = offsets[line]
        ts = float(next(t["timestampSec"] for t in scenario["turns"] if t["lineNumber"] == line))
        times[line] = ts + off
        how = "" if c >= MIN_CORRELATION else "; interpolated from the lines around it" if off != part else "; the part's offset"
        print(f"  line {line}: video = reader {off:+.2f} s (correlation {c:.2f}{how}) -> {times[line]:.2f} s")
    if a.sync_only:
        return

    out = a.out or Path(tempfile.mkdtemp(prefix=f"story-youtube-{a.slug}-"))
    out.mkdir(parents=True, exist_ok=True)
    video = download(entry["id"], "video.mp4")
    url = f"{a.site.rstrip('/')}/?story={a.slug}" + (f"&{a.params}" if a.params else "")
    cap = out / "reader"
    # the reader doesn't replay a line's pre-events as a timeline: it applies the line's state and starts its voice
    # (App, once the stage is in or the start button is clicked) and motions at once, so the delay runs from there,
    # as the video's from the voice (105-ep4-part3 line 1: waiting its 11 s of pre-events too put the reader 11 s late)
    r = subprocess.run(["node", str(ROOT / "scripts" / "story_capture.mjs"), "--url", url, "--lines", ",".join(map(str, lines)),
                        "--delay", str(a.delay), "--scale", str(a.scale), "--out", str(cap)], text=True)
    if r.returncode:
        sys.exit("capture failed")
    ch = round(CELL_W * 9 / 16)
    grid = Image.new("RGB", (CELL_W * 2, ch * len(lines)), (0, 0, 0))
    for i, line in enumerate(lines):
        t = times[line] + a.delay
        theirs = video_frame(video, t, out / f"L{line}_video.png")
        ours = Image.open(cap / f"L{line}.png").convert("RGB")
        ours.save(out / f"L{line}_reader.png")
        grid.paste(label(theirs.resize((CELL_W, ch)), f"YouTube {t:.2f} s"), (0, i * ch))
        grid.paste(label(ours.resize((CELL_W, ch)), f"reader line {line} +{a.delay:g} s"), (CELL_W, i * ch))
    grid.save(out / "grid.png")
    print(out / "grid.png")


if __name__ == "__main__":
    main()
