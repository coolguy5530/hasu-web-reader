#!/usr/bin/env python3
"""Align decoded rhythm-game charts against every Fes×LIVE concert's `audio.m4a`.

For every song in `public/assets/live/fes-*/index.json` that has a matching rhythm-game chart
(`rhythmgame_chart_<musicId>_04.json`):
1. Decodes the game's own rhythm-game track `bgm_live_<soundId>.acb` (from `data-inspect/raw-cri/`
   via `scripts/vgmstream_wasm.cjs`) and extracts the song's window from `fes-<id>/audio.m4a`
   (via `ffmpeg`, 22,050 Hz mono).
2. Computes centered-STFT spectral-flux onset envelopes (`n_fft=1024`, `hop=220` ≈ 9.98 ms) for
   both tracks and cross-correlates the opening 45 s of the game track against the live segment
   (searching around `timeline.start`, with parabolic sub-frame peak refinement), then refines it by
   the median drift of 10 s windows over the first 60 s, to find `audioOffsetSec`, where chart `t = 0`
   starts in `audio.m4a`.
3. Compares 48-band spectra second by second at that offset and at the best later shift of the game
   track's last 12 s, to classify:
   - `full`: the Fes×LIVE plays the same game-size cut as `bgm_live_<soundId>.acb`: one segment;
   - `split`: the live plays a longer arrangement and the game's cut is spliced from it: the chart
     plays at `audioOffsetSec` up to `spliceChartSec` (found to one 20 ms spectrum frame), then at
     `outroAudioOffsetSec` (`extraLiveSec` later). `segments` lists both; `validUntilSec` is the
     splice, where the first segment ends, not where the chart stops;
   - `mismatch`: different tempo or arrangement (e.g. acoustic/ballad version): no segments.
4. Scores Master-chart note times against the live audio's onset peaks (onset enrichment ratio,
   median distance to nearest peak, % within 35 ms / 50 ms) and writes the alignment table to JSON.

Usage:
  uv run --group data python -I scripts/align_charts.py \
      --charts .inspect-tmp/charts \
      --out .inspect-tmp/charts/alignments.json
"""
from __future__ import annotations

import argparse
import concurrent.futures
import csv
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unicodedata
import wave
from pathlib import Path
from typing import Any

import numpy as np

# Reuse Hailstorm helpers and repo discovery from decode_charts.py
sys.path.insert(0, str(Path(__file__).resolve().parent))
import decode_charts as dc  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SR = 22050
N_FFT = 1024
HOP = 220  # 9.977 ms per frame at 22050 Hz


def norm_title(s: str) -> str:
    return unicodedata.normalize("NFKC", s).strip().replace(" ", "").replace("\u3000", "").lower()


def load_wav_mono(path: Path) -> tuple[int, np.ndarray]:
    with wave.open(str(path), "rb") as w:
        sr = w.getframerate()
        x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
    return sr, x


def spectral_features(x: np.ndarray, sr: int = SR, n_fft: int = 2048, hop: int = 441) -> tuple[np.ndarray, float]:
    """50 fps unit-normalized 48-band log-magnitude spectrum (60..8000 Hz) for melody/splice matching."""
    if len(x) < n_fft + hop:
        return np.zeros((1, 48), dtype=np.float32), sr / hop
    win = np.hanning(n_fft).astype(np.float32)
    nf = 1 + (len(x) - n_fft) // hop
    frames = np.lib.stride_tricks.as_strided(
        x, shape=(nf, n_fft), strides=(x.strides[0] * hop, x.strides[0])
    )
    mag = np.abs(np.fft.rfft(frames * win, axis=1))
    freqs = np.fft.rfftfreq(n_fft, 1.0 / sr)
    edges = np.geomspace(60.0, 8000.0, 49)
    bands = np.zeros((nf, 48), dtype=np.float32)
    for b in range(48):
        mask = (freqs >= edges[b]) & (freqs < edges[b + 1])
        if mask.any():
            bands[:, b] = np.log1p(10.0 * mag[:, mask].mean(axis=1))
    bands -= bands.mean(axis=1, keepdims=True)
    bands /= np.linalg.norm(bands, axis=1, keepdims=True) + 1e-8
    return bands, sr / hop


def onset_envelope(x: np.ndarray, sr: int = SR, n_fft: int = N_FFT, hop: int = HOP) -> tuple[np.ndarray, float, float]:
    """Centered-STFT positive spectral flux onset detection function."""
    if len(x) < n_fft + hop:
        return np.zeros(1, dtype=np.float32), sr / hop, (n_fft / 2.0) / sr
    win = np.hanning(n_fft).astype(np.float32)
    n_frames = 1 + (len(x) - n_fft) // hop
    frames = np.lib.stride_tricks.as_strided(
        x, shape=(n_frames, n_fft), strides=(x.strides[0] * hop, x.strides[0])
    )
    mag = np.abs(np.fft.rfft(frames * win, axis=1))
    log_mag = np.log1p(10.0 * mag)
    flux = np.maximum(0.0, np.diff(log_mag, axis=0)).mean(axis=1)
    flux = np.concatenate([[0.0], flux]).astype(np.float32)
    k = 15
    local_mean = np.convolve(flux, np.ones(k, dtype=np.float32) / k, mode="same")
    odf = np.maximum(0.0, flux - local_mean)
    fps = sr / hop
    t0 = (n_fft / 2.0) / sr
    return odf, fps, t0


def norm_xcorr_best(ref: np.ndarray, seg: np.ndarray) -> tuple[int, float, float]:
    """Normalized cross-correlation of `seg` sliding across `ref`; returns (best_idx, peak_corr, sub_idx)."""
    if len(ref) < len(seg) or len(seg) < 10:
        return 0, 0.0, 0.0
    s = seg - seg.mean()
    s_norm = float(np.sum(s * s))
    if s_norm <= 1e-12:
        return 0, 0.0, 0.0
    r = ref - ref.mean()
    corr = np.correlate(r, s, mode="valid")
    r_win_norm = np.convolve(r * r, np.ones(len(s), dtype=np.float64), mode="valid")
    ncorr = corr / np.sqrt(s_norm * np.maximum(r_win_norm, 1e-12))
    bi = int(np.argmax(ncorr))
    peak = float(ncorr[bi])
    sub = float(bi)
    if 0 < bi < len(ncorr) - 1:
        y0, y1, y2 = float(ncorr[bi - 1]), float(ncorr[bi]), float(ncorr[bi + 1])
        denom = y0 - 2.0 * y1 + y2
        if abs(denom) > 1e-12:
            delta = 0.5 * (y0 - y2) / denom
            if abs(delta) <= 1.0:
                sub = bi + delta
    return bi, peak, sub


def score_notes_on_odf(
    odf: np.ndarray, fps: float, t0: float, note_times: list[float], window_ms: float = 25.0
) -> dict[str, Any]:
    """Measure onset energy enrichment and nearest-peak distance for note times."""
    n = len(odf)
    dur = n / fps
    ts = np.array([t for t in note_times if 0.5 <= t <= dur - 0.5], dtype=np.float64)
    if len(ts) == 0:
        return {"notesChecked": 0, "onsetRatio": 0.0, "medianPeakMs": None, "within35msPct": 0.0, "within50msPct": 0.0}

    win_f = max(1, int(round((window_ms / 1000.0) * fps)))
    padded = np.pad(odf, (win_f, win_f), mode="constant")
    roll_max = np.lib.stride_tricks.sliding_window_view(padded, 2 * win_f + 1).max(axis=1)
    baseline = float(roll_max.mean()) + 1e-12
    idx = np.round((ts - t0) * fps).astype(int)
    valid = (idx >= 0) & (idx < n)
    ratio = float(roll_max[idx[valid]].mean()) / baseline if valid.any() else 0.0

    thr = float(odf.mean() + 0.5 * odf.std())
    peaks = np.where((odf[1:-1] > odf[:-2]) & (odf[1:-1] >= odf[2:]) & (odf[1:-1] > thr))[0] + 1
    peak_times = peaks / fps + t0
    if len(peak_times) == 0:
        return {"notesChecked": int(len(ts)), "onsetRatio": round(ratio, 3), "medianPeakMs": None, "within35msPct": 0.0, "within50msPct": 0.0}

    dists = []
    for t in ts:
        j = int(np.searchsorted(peak_times, t))
        d = 999.0
        if j < len(peak_times):
            d = min(d, abs(float(peak_times[j]) - float(t)))
        if j > 0:
            d = min(d, abs(float(peak_times[j - 1]) - float(t)))
        dists.append(d * 1000.0)
    da = np.array(dists, dtype=np.float64)
    return {
        "notesChecked": int(len(ts)),
        "onsetRatio": round(ratio, 3),
        "medianPeakMs": round(float(np.median(da)), 2),
        "within35msPct": round(float((da <= 35.0).mean() * 100.0), 1),
        "within50msPct": round(float((da <= 50.0).mean() * 100.0), 1),
    }


MAX_WAV_BYTES = 600 * SR * 2 + 1_000_000  # 10 minutes of 22,050 Hz mono s16


def decode_acb_to_wav22k(
    acb_src: Path,
    sound_id: int,
    cache_dir: Path,
    vgmstream_js: Path,
    driver_cjs: Path,
    ffmpeg_bin: str,
) -> Path:
    """Decode `bgm_live_<soundId>.acb` to a cached 22,050 Hz mono WAV."""
    out_wav = cache_dir / f"bgm_live_{sound_id}_22k.wav"
    if out_wav.is_file() and out_wav.stat().st_size > 1000:
        return out_wav
    cache_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=f"acb_{sound_id}_") as td:
        td_path = Path(td)
        acb_copy = td_path / f"bgm_live_{sound_id}.acb"
        shutil.copyfile(acb_src, acb_copy)
        subprocess.run(
            [
                "node",
                str(driver_cjs),
                str(vgmstream_js),
                str(td_path),
                str(acb_copy),
                "--",
                "-o",
                "out.wav",
                acb_copy.name,
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
        tmp_out = out_wav.with_suffix(".tmp.wav")
        subprocess.run(
            # bounded (a song is under 10 minutes): -t and -fs, so a bad decode can't fill the disk
            [ffmpeg_bin, "-y", "-v", "error", "-i", str(td_path / "out.wav"), "-t", "600", "-ac", "1", "-ar", str(SR),
             "-fs", str(MAX_WAV_BYTES), str(tmp_out)],
            check=True,
        )
        tmp_out.replace(out_wav)
    return out_wav


def extract_live_segment(
    audio_m4a: Path, start_s: float, dur_s: float, out_wav: Path, ffmpeg_bin: str
) -> None:
    subprocess.run(
        [
            ffmpeg_bin,
            "-y",
            "-v",
            "error",
            "-ss",
            f"{start_s:.3f}",
            "-t",
            f"{dur_s:.3f}",
            "-i",
            str(audio_m4a),
            "-ac",
            "1",
            "-ar",
            str(SR),
            "-fs",
            str(int(dur_s * SR * 2) + 1_000_000),
            str(out_wav),
        ],
        check=True,
    )


def match_music_id(
    title_ja: str, by_title: dict[str, list[dict[str, Any]]]
) -> tuple[dict[str, Any] | None, str]:
    nt = norm_title(title_ja)
    exact = [c for c in by_title.get(nt, []) if c["hasChart"]]
    if exact:
        return exact[0], "exact"
    # another version of the same song (its title without the version in brackets), standing in for one the dump
    # has no chart for (docs/data-not-from-the-dump.md); the same bare title, not a prefix (マハラジャンボリーⅡ)
    base = bare_title(title_ja)
    pref = [c for k, v in by_title.items() if bare_title(k) == base for c in v if c["hasChart"]]
    if pref:
        return pref[0], "version_variant"
    return None, "none"


def bare_title(title: str) -> str:
    """A song title without its version: `Dream Believers（104期Ver.）` → `dreambelievers`."""
    return norm_title(title).split("(")[0]


def find_ffmpeg() -> str:
    for cand in (shutil.which("ffmpeg"), str(Path.home() / ".local/bin/ffmpeg"), "/opt/homebrew/bin/ffmpeg"):
        if cand and os.path.isfile(cand):
            return cand
    raise SystemExit("ffmpeg not found")


def align_one_performance(
    live_id: str,
    tl_index: int,
    seg: dict[str, Any],
    next_start: float | None,
    audio_m4a: Path,
    music: dict[str, Any],
    match_kind_title: str,
    chart: dict[str, Any],
    game_odf: np.ndarray,
    game_fps: float,
    game_t0: float,
    game_dur: float,
    game_spec: np.ndarray,
    spec_fps: float,
    ffmpeg_bin: str,
) -> dict[str, Any]:
    tl_start = float(seg["start"])
    win_start = max(0.0, tl_start - 10.0)
    seg_span = (next_start - tl_start) if (next_start is not None and next_start > tl_start + 30.0) else 340.0
    win_dur = min(max(seg_span + 20.0, game_dur + 45.0), 420.0)

    with tempfile.TemporaryDirectory(prefix=f"live_{live_id}_{tl_index}_") as td:
        seg_wav = Path(td) / "seg.wav"
        extract_live_segment(audio_m4a, win_start, win_dur, seg_wav, ffmpeg_bin)
        _, xl = load_wav_mono(seg_wav)

    live_odf, live_fps, live_t0 = onset_envelope(xl, SR)
    live_spec, _ = spectral_features(xl, SR)
    chart_end_sec = max((n.get("endTime", n["time"]) for n in chart["notes"]), default=game_dur)
    note_times_all = [n["time"] for n in chart["notes"]]

    # 1. Align opening 45 s of game track against live segment around timeline.start
    probe_dur = min(45.0, game_dur * 0.75)
    probe_n = int(round(probe_dur * game_fps))
    ref_end = min(len(live_odf), int(round((tl_start - win_start + 55.0 + probe_dur) * live_fps)))
    _, open_corr, open_sub = norm_xcorr_best(live_odf[:ref_end], game_odf[:probe_n])
    audio_offset_sec = win_start + open_sub / live_fps

    # Refine audio_offset_sec using median drift of 10 s windows in first 60 s within +/-60 ms
    def local_lock(c_start: float, c_end: float, offset_sec: float) -> tuple[float, float]:
        i0 = int(round(c_start * game_fps))
        i1 = int(round(c_end * game_fps))
        if i1 - i0 < 15:
            return 0.0, 0.0
        seg_o = game_odf[i0:i1]
        exp_t = offset_sec + c_start - win_start
        pad_s = 0.06
        j0 = max(0, int(round((exp_t - pad_s) * live_fps)))
        j1 = min(len(live_odf), int(round((exp_t + (c_end - c_start) + pad_s) * live_fps)))
        if j1 - j0 < len(seg_o):
            return 0.0, 0.0
        _, c_corr, c_sub = norm_xcorr_best(live_odf[j0:j1], seg_o)
        actual_off = win_start + (j0 + c_sub) / live_fps - c_start
        return c_corr, (actual_off - offset_sec) * 1000.0

    drifts = []
    for ts in range(0, min(60, int(game_dur) - 10), 5):
        cc, dd = local_lock(float(ts), float(ts + 10), audio_offset_sec)
        if cc >= 0.35 and abs(dd) <= 40.0:
            drifts.append(dd)
    if len(drifts) >= 2:
        audio_offset_sec += float(np.median(drifts)) / 1000.0
    delta_from_tl = audio_offset_sec - tl_start

    # 2. Spectral cosine similarity per second at shift=0 vs best later outro shift (finds a game-cut splice)
    off_f = max(0, int(round((audio_offset_sec - win_start) * spec_fps)))
    live_from_off = live_spec[off_f:]
    n_sec = int(min(len(game_spec), len(live_from_off)) // spec_fps)
    sims_0 = [
        float(np.mean(np.sum(game_spec[int(s * spec_fps) : int((s + 1) * spec_fps)] * live_from_off[int(s * spec_fps) : int((s + 1) * spec_fps)], axis=1)))
        for s in range(n_sec)
    ]

    # Search for a later outro match using the final 12 s of the game track (skipping final 2 s fadeout)
    tail_end_s = max(14.0, min(game_dur - 2.0, chart_end_sec))
    tail_dur_s = min(12.0, tail_end_s * 0.25)
    tail_start_s = tail_end_s - tail_dur_s
    t_i0 = int(round(tail_start_s * spec_fps))
    t_i1 = int(round(tail_end_s * spec_fps))
    tail_g = game_spec[t_i0:t_i1]

    # Compare tail similarity at shift=0 vs shifts >= +10 s
    tail_sim_0 = (
        float(np.mean(np.sum(tail_g * live_from_off[t_i0:t_i1], axis=1)))
        if t_i1 <= len(live_from_off)
        else 0.0
    )
    max_shift_s = max(0.0, (len(live_from_off) - t_i1) / spec_fps)
    best_shift_s, best_tail_sim = 0.0, tail_sim_0
    if max_shift_s > 10.0 and len(tail_g) > 20:
        for shift_s in np.arange(10.0, max_shift_s, 0.25):
            j0 = t_i0 + int(round(shift_s * spec_fps))
            j1 = j0 + len(tail_g)
            if j1 <= len(live_from_off):
                s_val = float(np.mean(np.sum(tail_g * live_from_off[j0:j1], axis=1)))
                if s_val > best_tail_sim:
                    best_tail_sim = s_val
                    best_shift_s = float(shift_s)

    # A true game-cut splice exists when a later outro shift beats shift=0 by a clear margin (+0.08) and has strong similarity (>=0.65)
    outro_re_lock: dict[str, Any] | None = None
    if best_shift_s >= 10.0 and best_tail_sim >= 0.65 and (best_tail_sim - tail_sim_0) >= 0.08:
        # Refine outro shift to ~1 ms using onset-envelope xcorr in +/-0.5 s around best_shift_s
        o_i0 = int(round(tail_start_s * game_fps))
        o_i1 = int(round(tail_end_s * game_fps))
        seg_o = game_odf[o_i0:o_i1]
        exp_t = audio_offset_sec + best_shift_s + tail_start_s - win_start
        j0 = max(0, int(round((exp_t - 0.5) * live_fps)))
        j1 = min(len(live_odf), int(round((exp_t + tail_dur_s + 0.5) * live_fps)))
        if j1 - j0 >= len(seg_o):
            _, o_corr, o_sub = norm_xcorr_best(live_odf[j0:j1], seg_o)
            outro_offset = win_start + (j0 + o_sub) / live_fps - tail_start_s
            best_shift_s = outro_offset - audio_offset_sec
        else:
            outro_offset = audio_offset_sec + best_shift_s

        # Compute per-second spectral similarity at outro_offset and find optimal single splice second k
        shift_f = int(round(best_shift_s * spec_fps))
        sims_outro = [
            float(
                np.mean(
                    np.sum(
                        game_spec[int(s * spec_fps) : int((s + 1) * spec_fps)]
                        * live_from_off[int(s * spec_fps) + shift_f : int((s + 1) * spec_fps) + shift_f],
                        axis=1,
                    )
                )
            )
            if int((s + 1) * spec_fps) + shift_f <= len(live_from_off)
            else 0.0
            for s in range(n_sec)
        ]
        # Optimal split point k in [20, n_sec - 4] maximizing sum(sims_0[:k]) + sum(sims_outro[k:])
        lo_k = min(20, max(5, n_sec // 4))
        hi_k = max(lo_k + 1, n_sec - 3)
        best_k = max(range(lo_k, hi_k), key=lambda k: sum(sims_0[:k]) + sum(sims_outro[k:]))
        # Then to one spectrum frame (20 ms) within a second either side: the same prefix + suffix sum, frame by frame
        # (frames outside [a, b) count the same wherever the cut falls in it)
        a = max(0, int(round((best_k - 1) * spec_fps)))
        b = min(int(round((best_k + 1) * spec_fps)), len(game_spec), len(live_from_off) - shift_f)
        splice_sec = float(best_k)
        if b > a:
            g = game_spec[a:b]
            f0 = np.sum(g * live_from_off[a:b], axis=1)
            fo = np.sum(g * live_from_off[a + shift_f : b + shift_f], axis=1)
            score = np.concatenate([[0.0], np.cumsum(f0)]) + (fo.sum() - np.concatenate([[0.0], np.cumsum(fo)]))
            splice_sec = (a + int(np.argmax(score))) / spec_fps
        prefix_sim = float(np.mean(sims_0[:best_k]))
        tail_sim_at_0 = float(np.mean(sims_0[best_k:]))
        tail_sim_at_outro = float(np.mean(sims_outro[best_k:]))
        if tail_sim_at_outro - tail_sim_at_0 >= 0.08:
            outro_re_lock = {
                "spliceChartSec": round(splice_sec, 3),
                "outroAudioOffsetSec": round(outro_offset, 4),
                "extraLiveSec": round(best_shift_s, 3),
                "prefixSpecSim": round(prefix_sim, 3),
                "tailSpecSimAtZero": round(tail_sim_at_0, 3),
                "tailSpecSimAtOutro": round(tail_sim_at_outro, 3),
            }

    mean_spec_sim = float(np.mean(sims_0)) if sims_0 else 0.0

    # 3. Classify & build runtime segments + onset stats
    if open_corr < 0.22 or mean_spec_sim < 0.45:
        status = "mismatch"
        valid_until = 0.0
        segments_out: list[dict[str, Any]] = []
    elif outro_re_lock is not None:
        status = "split"
        valid_until = outro_re_lock["spliceChartSec"]
        segments_out = [
            {"chartStartSec": 0.0, "chartEndSec": valid_until, "audioOffsetSec": round(audio_offset_sec, 4)},
            {
                "chartStartSec": valid_until,
                "chartEndSec": round(chart_end_sec, 3),
                "audioOffsetSec": outro_re_lock["outroAudioOffsetSec"],
            },
        ]
    else:
        status = "full"
        valid_until = round(chart_end_sec, 3)
        segments_out = [
            {"chartStartSec": 0.0, "chartEndSec": valid_until, "audioOffsetSec": round(audio_offset_sec, 4)}
        ]

    # Note onset stats using the aligned segment offset(s)
    if status == "split" and outro_re_lock is not None:
        cut = outro_re_lock["spliceChartSec"]
        o_off = outro_re_lock["outroAudioOffsetSec"]
        shifted = [(t + audio_offset_sec - win_start) if t < cut else (t + o_off - win_start) for t in note_times_all]
    else:
        shifted = [t + audio_offset_sec - win_start for t in note_times_all]
    stats_aligned = score_notes_on_odf(live_odf, live_fps, live_t0, shifted)

    res: dict[str, Any] = {
        "liveId": live_id,
        "timelineIndex": tl_index,
        "timeline": seg.get("timeline"),
        "label": seg.get("label"),
        "songId": seg.get("songId"),
        "titleJa": seg.get("titleJa"),
        "titleEn": seg.get("titleEn"),
        "timelineStartSec": round(tl_start, 3),
        "musicId": music["id"],
        "chartTitle": music["title"],
        "titleMatch": match_kind_title,
        "bpm": chart["bpms"][0]["bpm"] if chart["bpms"] else None,
        "multiBpm": len(chart["bpms"]) > 1,
        "chartDurationSec": round(chart_end_sec, 3),
        "gameAudioDurationSec": round(game_dur, 3),
        "status": status,
        "audioOffsetSec": round(audio_offset_sec, 4),
        "deltaFromTimelineStartSec": round(delta_from_tl, 4),
        "validUntilSec": valid_until,
        "openingCorr": round(open_corr, 3),
        "fullSpecSim": round(mean_spec_sim, 3),
        "onsetStats": stats_aligned,
        "segments": segments_out,
    }
    if outro_re_lock is not None:
        res["outroReLock"] = outro_re_lock
    return res


def main() -> None:
    main_root = dc.find_main_repo(ROOT)
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--charts", type=Path, default=ROOT / ".inspect-tmp" / "charts", help="decoded chart JSON dir")
    ap.add_argument("--live-root", type=Path, default=main_root / "public" / "assets" / "live", help="dir with fes-* lives")
    ap.add_argument("--raw-cri", type=Path, default=main_root / "data-inspect" / "raw-cri", help="extracted CRI banks dir")
    ap.add_argument(
        "--manifest",
        type=Path,
        default=main_root / "data-inspect" / "mega-metadata" / "ios" / "R2606002" / "manifest.sqlite",
    )
    ap.add_argument(
        "--masterdata",
        type=Path,
        default=main_root / ".inspect-tmp" / "gam0454" / "dl" / "masterdata-decoded",
    )
    ap.add_argument(
        "--vgmstream",
        type=Path,
        default=main_root / ".inspect-tmp" / "tools" / "vgmstream-wasm" / "vgmstream-cli.js",
    )
    ap.add_argument("--bgm-cache", type=Path, default=dc.shared_cache(main_root, "_bgm_cache"))
    ap.add_argument("--out", type=Path, default=ROOT / ".inspect-tmp" / "charts" / "alignments.json")
    ap.add_argument("--lives", nargs="*", help="optional subset of live ids (e.g. fes-20251228)")
    args = ap.parse_args()

    ffmpeg_bin = find_ffmpeg()
    driver_cjs = ROOT / "scripts" / "vgmstream_wasm.cjs"

    # songs with a Master chart, the one aligned
    chart_mids = {
        int(p.stem.split("_")[2])
        for p in args.charts.glob("rhythmgame_chart_*_04.json")
        if p.stem.split("_")[2].isdigit()
    }
    if not chart_mids:
        raise SystemExit(f"No decoded charts found in {args.charts}; run scripts/decode_charts.py --all first")

    # Load musics.tsv
    by_title: dict[str, list[dict[str, Any]]] = {}
    with open(args.masterdata / "musics.tsv", encoding="utf-8") as f:
        for r in list(csv.reader(f, delimiter="\t", quoting=csv.QUOTE_NONE))[1:]:
            if len(r) >= 18 and r[0].isdigit():
                mid = int(r[0])
                rec = {
                    "id": mid,
                    "title": r[2],
                    "soundId": int(r[5]),
                    "gen": int(r[7]),
                    "playTimeMs": int(r[17]),
                    "hasChart": mid in chart_mids,
                }
                by_title.setdefault(norm_title(r[2]), []).append(rec)

    # Collect matching Fes×LIVE performances
    live_dirs = sorted(args.live_root.glob("fes-*"))
    if args.lives:
        wanted_lives = set(args.lives)
        live_dirs = [d for d in live_dirs if d.name in wanted_lives]

    jobs: list[tuple[str, int, dict[str, Any], float | None, Path, dict[str, Any], str]] = []
    unmatched: list[dict[str, Any]] = []
    for live_dir in live_dirs:
        idx_p = live_dir / "index.json"
        audio_p = live_dir / "audio.m4a"
        if not idx_p.is_file() or not audio_p.is_file():
            continue
        idx = json.loads(idx_p.read_text(encoding="utf-8"))
        tls = idx.get("timelines", [])
        for i, seg in enumerate(tls):
            if seg.get("kind") != "song" or not seg.get("titleJa"):
                continue
            music, mkind = match_music_id(seg["titleJa"], by_title)
            if music is None:
                unmatched.append({"liveId": live_dir.name, "songId": seg.get("songId"), "titleJa": seg.get("titleJa")})
                continue
            nxt = float(tls[i + 1]["start"]) if i + 1 < len(tls) else None
            jobs.append((live_dir.name, i, seg, nxt, audio_p, music, mkind))

    # Resolve ACB paths for all needed unique soundIds
    con = sqlite3.connect(f"file:{args.manifest}?mode=ro", uri=True)
    needed_sids = sorted({j[5]["soundId"] for j in jobs})
    acb_paths: dict[int, Path] = {}
    for sid in needed_sids:
        lbl = f"bgm_live_{sid}.acb"
        row = con.execute("select size, checksum from record where label = ?", (lbl,)).fetchone()
        if not row:
            raise SystemExit(f"{lbl} missing from manifest")
        rn = dc.real_name(lbl, row[1], row[0])
        p = args.raw_cri / f"raw/{rn[:2]}/{rn}"
        if not p.is_file():
            raise SystemExit(f"{lbl} not found at {p}")
        acb_paths[sid] = p

    print(f"Decoding {len(needed_sids)} unique game BGM ACBs (parallel)...")
    wav_paths: dict[int, Path] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        futs = {
            pool.submit(
                decode_acb_to_wav22k, acb_paths[sid], sid, args.bgm_cache, args.vgmstream, driver_cjs, ffmpeg_bin
            ): sid
            for sid in needed_sids
        }
        for fut in concurrent.futures.as_completed(futs):
            sid = futs[fut]
            wav_paths[sid] = fut.result()

    # Precompute game onset envelopes & spectral features, and load Master charts
    game_feats: dict[int, tuple[np.ndarray, float, float, float, np.ndarray, float]] = {}
    for sid, wp in wav_paths.items():
        _, xg = load_wav_mono(wp)
        odf, fps, t0 = onset_envelope(xg, SR)
        spec, sfps = spectral_features(xg, SR)
        game_feats[sid] = (odf, fps, t0, len(xg) / SR, spec, sfps)

    charts_cache: dict[int, dict[str, Any]] = {}
    for j in jobs:
        mid = j[5]["id"]
        if mid not in charts_cache:
            charts_cache[mid] = json.loads((args.charts / f"rhythmgame_chart_{mid}_04.json").read_text(encoding="utf-8"))

    print(f"Aligning {len(jobs)} Fes×LIVE performances across {len(live_dirs)} concerts...")
    results: list[dict[str, Any]] = []
    for live_id, tl_idx, seg, nxt, audio_p, music, mkind in jobs:
        sid = music["soundId"]
        godf, gfps, gt0, gdur, gspec, sfps = game_feats[sid]
        res = align_one_performance(
            live_id,
            tl_idx,
            seg,
            nxt,
            audio_p,
            music,
            mkind,
            charts_cache[music["id"]],
            godf,
            gfps,
            gt0,
            gdur,
            gspec,
            sfps,
            ffmpeg_bin,
        )
        results.append(res)
        st = res["onsetStats"]
        extra = ""
        if res["status"] == "split":
            o = res["outroReLock"]
            extra = (
                f" splice@{o['spliceChartSec']:.2f}s (+{o['extraLiveSec']:.1f}s live, "
                f"sim {o['tailSpecSimAtZero']:.2f}->{o['tailSpecSimAtOutro']:.2f})"
            )
        print(
            f"  {live_id:14s} {music['id']} {res['status']:8s} "
            f"offset={res['audioOffsetSec']:8.3f}s (dt={res['deltaFromTimelineStartSec']:+6.2f}s) "
            f"spec={res['fullSpecSim']:.2f} ratio={st['onsetRatio']:.2f}x med={st['medianPeakMs']}ms{extra}  {res['titleJa']}"
        )

    counts = {s: sum(1 for r in results if r["status"] == s) for s in ("full", "split", "mismatch")}
    summary = {
        "format": "rhythm-chart-alignments/1",
        "concertsChecked": len(live_dirs),
        "matchedPerformances": len(results),
        "unmatchedPerformances": len(unmatched),
        "statusCounts": counts,
        "alignments": results,
        "unmatched": unmatched,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"\nWrote {args.out}: {counts}, unmatched={len(unmatched)}")


if __name__ == "__main__":
    main()
