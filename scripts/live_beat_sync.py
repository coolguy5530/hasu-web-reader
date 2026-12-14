#!/usr/bin/env python3
"""Where a concert's body motion sits against its music: per song, the lag between the members' movement and the beats.

live_lip_sync.py measures the lips against the audio. In the 2023 SyncMotionData recordings the lip-sync comes in its
own CommandPackets, timed apart from the body, so it can't place the body; the songs can. Per song (index.json
timelines of kind "song", trimmed 10 s at the start and 5 s at the end) this cross-correlates the summed muscle speed of
every member (motion/chunk_*.bin) with the audio's onset strength (positive spectral flux of a 1024-point log spectrum,
10 ms hop) over ±1 s. Positive lag: the movement comes after the beat.

Measured 2026-12-14: the ReceiveMotion and ALST concerts land at -0.08 to +0.2 s (typically +0.05; the choreography
itself leads or trails the beat a little), 103期12月度 and 1月度 at 0.31-0.36 s before mrs_export.py --body-delay 0.30
and +0.01 to +0.06 s after. Peaks are weak (correlation 0.02-0.05) but consistent across songs; a song whose peak
disagrees with the rest (an Overture, a ballad) is noise. docs/live-viewer.md, "The 2023 SyncMotionData body".

Reads <dir>/<live>/index.json, motion/ and audio.m4a (the local store by default; --dir for a staged export). Needs
ffmpeg on PATH.

Usage:
  uv run scripts/live_beat_sync.py fes-20231228 fes-20240131 [--dir .inspect-tmp/smd]
"""
from __future__ import annotations

import argparse
import json
import struct
import subprocess
from pathlib import Path

import numpy as np

HOP = 0.01  # s
MAX_LAG = 1.0  # s


def motion_speed(live: Path) -> dict[int, tuple[np.ndarray, np.ndarray]]:
    """character id -> (times, summed absolute muscle change per second), from the LLM1 chunks (alst_export.write_chunk)."""
    parts: dict[int, list] = {}
    for f in sorted((live / "motion").glob("chunk_*.bin")):
        b = f.read_bytes()
        n_members = struct.unpack_from("<H", b, 6)[0]
        o = 16
        for _ in range(n_members):
            cid, _, n = struct.unpack_from("<HHI", b, o)
            o += 8
            t = np.frombuffer(b, np.float32, n, o).astype(np.float64)
            o += 4 * n + 12 * n + 16 * n  # times, positions, rotations
            mus = np.frombuffer(b, np.int16, 95 * n, o).reshape(n, 95).astype(np.float64) / 1000
            o = (o + 190 * n + 3) & ~3
            if n > 1:
                parts.setdefault(cid, []).append((t[1:], np.abs(np.diff(mus, axis=0)).sum(1) / np.maximum(np.diff(t), 1e-3)))
    out = {}
    for cid, p in parts.items():
        t, s = np.concatenate([x[0] for x in p]), np.concatenate([x[1] for x in p])
        k = np.argsort(t)
        out[cid] = (t[k], s[k])
    return out


def onset_strength(audio: Path, a: float, b: float) -> np.ndarray:
    pcm = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{a:.3f}", "-t", f"{b - a:.3f}", "-i", str(audio), "-ac", "1",
                          "-ar", "16000", "-f", "s16le", "-"], capture_output=True, check=True).stdout
    x = np.frombuffer(pcm, np.int16).astype(np.float64)
    hop, win = int(16000 * HOP), 1024
    n = (len(x) - win) // hop
    frames = np.stack([x[i * hop:i * hop + win] for i in range(n)]) * np.hanning(win)
    mag = np.log1p(np.abs(np.fft.rfft(frames, axis=1)))
    return np.concatenate([[0.0], np.maximum(np.diff(mag, axis=0), 0).sum(1)])


def song_lags(live: Path) -> list[dict]:
    ix = json.loads((live / "index.json").read_text())
    tl = ix["timelines"]
    speed = motion_speed(live)
    out = []
    for i, t in enumerate(tl):
        if t.get("kind") != "song":
            continue
        a, b = t["start"] + 10, (tl[i + 1]["start"] if i + 1 < len(tl) else ix["duration"]) - 5
        if b - a < 60:
            continue
        grid = np.arange(a, b, HOP)
        s = np.zeros_like(grid)
        for times, sp in speed.values():
            m = (times >= a - 1) & (times <= b + 1)
            if m.sum() > 100:
                s += np.interp(grid, times[m], sp[m])
        e = onset_strength(live / "audio.m4a", a, b)
        n = min(len(e), len(s))
        z = lambda v: (v - v.mean()) / (v.std() + 1e-9)  # noqa: E731
        S, E = z(s[:n]), z(e[:n])
        lags = np.arange(-round(MAX_LAG / HOP), round(MAX_LAG / HOP) + 1)
        cc = np.array([np.mean(S[max(0, l):n - max(0, -l)] * E[max(0, -l):n - max(0, l)]) for l in lags])
        k = int(np.argmax(cc))
        out.append({"song": t.get("label", t["timeline"]), "lag": round(float(lags[k] * HOP), 2), "corr": round(float(cc[k]), 3)})
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("lives", nargs="+")
    ap.add_argument("--dir", type=Path, default=Path.home() / "github/hasu-web-reader/public/assets/live",
                    help="where <live>/ is (default: the main checkout's local store)")
    a = ap.parse_args()
    for live in a.lives:
        rows = song_lags(a.dir / live)
        lags = [r["lag"] for r in rows]
        med = round(float(np.median(lags)), 2) if lags else None
        print(f"{live:16} median {med}  " + "  ".join(f"{r['lag']:+.2f} ({r['corr']:.3f}) {r['song'][:14]}" for r in rows))


if __name__ == "__main__":
    main()
