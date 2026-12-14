#!/usr/bin/env python3
"""Measure how far a live's motion sits from its audio: the lag between the members' lip-sync data and audio.m4a.

The viewer's clock is audio.m4a (the archive video's audio), and the motion, faces, props and the stage timelines all
come from the recording on one clock, placed on video time by the exporter (alst_export.py --video-offset,
mrs_export.py --sync). The lip-sync stream (ALST/MRS ReceiveLipSync: A, I, U, E, O, 0 to 100) moves with the
members' voices, so cross-correlating the summed mouth opening of every member with the audio's 10 ms loudness
envelope (mrs_audio_sync.py's) shows where the recording landed: a positive lag means the sound comes after the
mouths (the motion is early), and the export needs that many seconds more delay (alst_export.py --video-offset
lower by the lag, mrs_export.py --sync higher by it). Windows whose correlation peak is under 0.25 (songs drowned by
the music, silence) are left out of the median.

Reads <store>/<live>/audio.m4a and <lip dir or store>/<live>/lip/chunk_NNNN.bin (the local store, the bucket's
layout: the main checkout's public/assets/live). Needs ffmpeg on PATH, and PyAV for mrs_audio_sync.py.

Measured 2026-12-14 (5-minute windows over each concert): the five ALST concerts and two late MRS ones were 0.27 to
0.79 s off and were re-exported; docs/live-viewer.md ("Audio sync") has the table.

Usage:
  uv run --with av scripts/live_lip_sync.py fes-20251031 [fes-...] [--window 300] [--lip-dir .inspect-tmp/resync]
"""
from __future__ import annotations

import argparse
import json
import math
import struct
import subprocess
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mrs_audio_sync import HOP, RATE, envelope, video_audio  # noqa: E402

STEP = HOP / RATE  # s per envelope sample (10 ms)
MAX_LAG = 3.0  # s searched either way
MIN_CORR = 0.25
MIN_WINDOW = 60.0  # s: a shorter final window isn't measured
HOLD_GAP = 0.2  # s: face.ts LipStore.sample holds the earlier sample across a longer gap


def default_store() -> Path:
    """The main checkout's public/assets/live (a worktree has none of its own)."""
    here = Path(__file__).resolve().parent
    try:
        common = subprocess.run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], cwd=here,
                                capture_output=True, text=True, check=True).stdout.strip()
        return Path(common).parent / "public/assets/live"
    except (OSError, subprocess.CalledProcessError):
        return here.parent / "public/assets/live"


def lip_chunk(path: Path) -> dict[int, tuple[np.ndarray, np.ndarray]]:
    """face.ts parseLipChunk: u16 member count at 6; per member u16 id, u32 n, f32 times, n × 6 bytes, 4-aligned."""
    b = path.read_bytes()
    out, o = {}, 8
    for _ in range(struct.unpack_from("<H", b, 6)[0]):
        cid, = struct.unpack_from("<H", b, o)
        n, = struct.unpack_from("<I", b, o + 4)
        o += 8
        t = np.frombuffer(b, np.float32, n, o).astype(np.float64)
        o += n * 4
        v = np.frombuffer(b, np.uint8, n * 6, o).reshape(n, 6)[:, :5].max(1).astype(np.float64)
        o = (o + n * 6 + 3) & ~3
        out[cid] = (t, v)
    return out


def sample_like_viewer(t: np.ndarray, v: np.ndarray, grid: np.ndarray) -> np.ndarray:
    """LipStore.sample: interpolate between neighbouring samples less than HOLD_GAP apart, else hold the earlier one;
    before the first sample, the first one."""
    lo = np.clip(np.searchsorted(t, grid, side="right") - 1, 0, len(t) - 1)
    hi = np.minimum(lo + 1, len(t) - 1)
    span = t[hi] - t[lo]
    k = np.where((span > 0) & (span < HOLD_GAP), np.clip((grid - t[lo]) / np.where(span > 0, span, 1), 0, 1), 0)
    return v[lo] * (1 - k) + v[hi] * k


def window_lag(audio: Path, lip: Path, cs: float, a: float, b: float) -> dict | None:
    grid = a + np.arange(round((b - a) / STEP)) * STEP
    mouth = np.zeros_like(grid)
    for i in range(int(a // cs), math.ceil(b / cs)):
        f = lip / f"chunk_{i:04d}.bin"
        if not f.exists():
            continue
        for t, v in lip_chunk(f).values():
            m = (t >= a - 1) & (t < b + 1)
            if m.sum() >= 10:
                k = np.argsort(t[m])
                mouth += np.where((grid >= t[m][k][0]) & (grid <= t[m][k][-1]), sample_like_viewer(t[m][k], v[m][k], grid), 0)
    if mouth.std() < 1e-3:
        return None
    en = envelope(video_audio(audio, a, b - a))
    n = min(len(en), len(mouth))
    if n < MIN_WINDOW / STEP:
        return None
    mo, en = (mouth[:n] - mouth[:n].mean()) / mouth[:n].std(), (en[:n] - en[:n].mean()) / (en[:n].std() or 1)
    # c[lag] = mean over the overlap of mouth(t) * sound(t + lag), from one FFT (mrs_audio_sync.py's correlation)
    size = 1 << int(np.ceil(np.log2(2 * n)))
    c = np.fft.irfft(np.fft.rfft(en, size) * np.conj(np.fft.rfft(mo, size)), size)
    lags = np.arange(-round(MAX_LAG / STEP), round(MAX_LAG / STEP) + 1)
    cc = c[lags % size] / (n - np.abs(lags))
    k = int(np.argmax(cc))
    return {"at": round(a), "lag": round(float(lags[k] * STEP), 2), "corr": round(float(cc[k]), 3)}


def measure(live: str, store: Path, lip_root: Path, window: float) -> dict:
    ix_path = next((p for p in (lip_root / live / "index.json", store / live / "index.json") if p.exists()), None)
    audio, lip = store / live / "audio.m4a", lip_root / live / "lip"
    missing = [str(p) for p in (ix_path or lip_root / live / "index.json", audio, lip) if not p.exists()]
    if missing:
        return {"live": live, "error": "missing " + ", ".join(missing)}
    ix = json.loads(ix_path.read_text())
    dur, cs = ix["duration"], ix.get("chunkSeconds", 60.0)
    starts = [float(a) for a in np.arange(0.0, dur, window) if dur - a >= MIN_WINDOW]
    wins = [w for a in starts if (w := window_lag(audio, lip, cs, a, min(a + window, dur)))]
    good = [w["lag"] for w in wins if w["corr"] >= MIN_CORR]
    return {"live": live, "title": ix.get("title"), "lag": round(float(np.median(good)), 2) if good else None,
            "range": [min(good), max(good)] if good else None, "windows": wins}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("lives", nargs="+")
    ap.add_argument("--store", type=Path, default=None, help="the local store's live folder (default: the main "
                    "checkout's public/assets/live)")
    ap.add_argument("--lip-dir", type=Path, help="where <live>/lip/ and index.json are (a staged export); default --store")
    ap.add_argument("--window", type=float, default=300.0, help="seconds per window (default 300)")
    a = ap.parse_args()
    store = a.store or default_store()
    for live in a.lives:
        r = measure(live, store, a.lip_dir or store, a.window)
        if "error" in r:
            print(f"{live}: {r['error']}")
            continue
        per = " ".join(f"{w['lag']:+.2f}" if w["corr"] >= MIN_CORR else "  .  " for w in r["windows"])
        print(f"{live:16} lag {r['lag']} (range {r['range']})  {per}  {r['title']}")


if __name__ == "__main__":
    main()
