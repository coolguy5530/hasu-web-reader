#!/usr/bin/env python3
"""Each song of a recorded Fes×LIVE concert as its own Ogg Vorbis, for the walk's concerts (M17a, BudsShow).

A concert's audio is one file for the whole show (the live store's <live>/audio.m4a, AAC, already on the recordings'
motion clock: the exporter baked the offsets in). Unity plays only WAV and Ogg, and a 70-minute show would be about
1.5 GB as PCM, so each song (index.json `timelines`, kind "song", from its start to the next entry's) is cut from it
with ffmpeg into ~/.cache/hasu-campus/live/<live>/<timeline>.ogg (a timeline sung twice: songs() below), outside the repo and never committed (CLAUDE.md:
audio stays local). Second 0 of a song's file is its start in the show, so the walk's clock is the song's start plus
the file's position.

Beside each it writes <timeline>.ref.f32: the first 20 s of the song decoded straight from audio.m4a (mono, 48 kHz,
little-endian float32), which a play-mode test cross-correlates with Unity's own decode of the Ogg (the audio must sit
within one motion frame, 67 ms, of the show's clock: issue #64). Each cut is checked here the same way against the
whole show decoded from its start, so a seek that landed off the song's start would show.

Usage: uv run --with numpy python -I tools/make_live_audio.py [live ...]   (default: fes-20251228)
"""
from __future__ import annotations

import json
import math
import os
import subprocess
import sys
from pathlib import Path

import numpy as np

MAIN = Path(os.environ.get("HASU_WEB_READER", Path.home() / "github" / "hasu-web-reader"))
STORE = Path(os.environ.get("HASU_ASSET_STORE", MAIN / "public" / "assets"))
CACHE = Path.home() / ".cache" / "hasu-campus" / "live"
RATE = 48000
REF_SECONDS = 20.0
QUALITY = "5"  # libvorbis -q:a 5, about 160 kbit/s: a 5-minute song is about 6 MB, decoded whole by PerformanceAudio


def decode(path: Path, start: float, seconds: float) -> np.ndarray:
    """Mono float32 PCM at RATE from `start` (s) for `seconds`, as ffmpeg decodes it (an accurate seek)."""
    out = subprocess.run(
        ["ffmpeg", "-v", "error", "-ss", f"{start:.6f}", "-i", str(path), "-t", f"{seconds:.6f}",
         "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"],
        check=True, capture_output=True).stdout
    return np.frombuffer(out, dtype="<f4")


def lag_ms(a: np.ndarray, b: np.ndarray, window: float = 0.25) -> float:
    """How far b lags a (ms), by cross-correlation within ±window s (positive: b is late)."""
    n = min(len(a), len(b))
    a, b = a[:n].astype(np.float64), b[:n].astype(np.float64)
    size = 1 << int(np.ceil(np.log2(2 * n)))
    corr = np.fft.irfft(np.fft.rfft(b, size) * np.conj(np.fft.rfft(a, size)), size)
    w = int(window * RATE)
    lags = np.concatenate([np.arange(0, w + 1), np.arange(-w, 0)])
    vals = np.concatenate([corr[: w + 1], corr[-w:]])
    return float(lags[int(np.argmax(vals))]) * 1000 / RATE


def songs(index: dict) -> list[tuple[str, float, float, str]]:
    """(file name, start, length, title) of each song: to the next entry's start, or the show's end. The name is its
    timeline's, and where a show sings one timeline twice (竜胆祭's Dream Believers at 660.7 s and 3341.4 s) each
    takes its start's whole second too, `<timeline>_<s>` (LiveShow.LiveSong.AudioPath names them the same way)."""
    tls = index["timelines"]
    out = []
    sung = [t["timeline"] for t in tls if t.get("kind") == "song"]
    for i, t in enumerate(tls):
        if t.get("kind") != "song":
            continue
        end = tls[i + 1]["start"] if i + 1 < len(tls) else index["duration"]
        # (the start as the walk reads it, a 32-bit float, so a start just short of a whole second names the same file)
        name = t["timeline"] if sung.count(t["timeline"]) == 1 else f"{t['timeline']}_{math.floor(np.float32(t['start']))}"
        out.append((name, float(t["start"]), float(end - t["start"]), t.get("titleEn") or t.get("label", "")))
    return out


def main(lives: list[str]) -> int:
    bad = 0
    for live in lives:
        base = STORE / "live" / live
        audio = base / "audio.m4a"
        if not audio.exists():
            print(f"{live}: no {audio}")
            bad += 1
            continue
        index = json.loads((base / "index.json").read_text(encoding="utf-8"))
        out_dir = CACHE / live
        out_dir.mkdir(parents=True, exist_ok=True)
        for timeline, start, length, title in songs(index):
            ogg = out_dir / f"{timeline}.ogg"
            subprocess.run(
                ["ffmpeg", "-v", "error", "-y", "-ss", f"{start:.6f}", "-i", str(audio), "-t", f"{length:.6f}",
                 "-map", "0:a:0", "-c:a", "libvorbis", "-q:a", QUALITY, "-ar", str(RATE), str(ogg)],
                check=True)
            ref = decode(audio, start, REF_SECONDS)
            (out_dir / f"{timeline}.ref.f32").write_bytes(ref.astype("<f4").tobytes())
            # the cut against the show decoded from its start (no seek at all), and against the seek's reference
            whole = decode(audio, 0, start + REF_SECONDS)[int(round(start * RATE)):]
            cut = decode(ogg, 0, REF_SECONDS)
            off_whole, off_ref = lag_ms(whole, cut), lag_ms(ref, cut)
            ok = abs(off_whole) <= 1000 / 15 and abs(off_ref) <= 1000 / 15
            bad += not ok
            print(f"{live} {timeline} {title}: {start:.3f} s for {length:.3f} s -> {ogg} ({ogg.stat().st_size / 1e6:.1f} MB); "
                  f"lag against the whole show {off_whole:+.2f} ms, against the seek {off_ref:+.2f} ms{'' if ok else '  TOO FAR'}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:] or ["fes-20251228"]))
