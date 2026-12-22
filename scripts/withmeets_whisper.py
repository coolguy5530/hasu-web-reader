"""Whisper large-v3 (mlx) over With×MEETS streams' VAD speech regions → <work>/transcript_whisper.json, the free
transcriber for withmeets_subs.py --asr whisper (and --retry-source whisper with --flagged). See withmeets_subs.py
WHISPER_* for what it gets wrong and how the transcript is cleaned.

usage (from a worktree off origin/main, in a terminal for --gpu):
  uv run --group subs --with mlx-whisper python -I scripts/withmeets_whisper.py [--gpu] [--force] [--flagged] <live ids...>
On an M-series GPU a 29-minute stream takes about 5.5 minutes (wm-20251218, 2026-12-20).
--gpu uses Metal (works from a normal terminal; inside the Claude Code sandbox Metal can't build its shaders,
so the default is CPU, ~1.2x real time). Regions: the Silero VAD's runs (withmeets_subs.speech_mask, cached as
speech.npy) joined across gaps under 0.5 s, up to 28 s each (Whisper's window is 30 s), each transcribed on its
own with the stream's cast and title in the initial prompt. A stream whose output exists is skipped (--force redoes it).
--flagged: only the regions inside the chunks the check flagged (check_audit.json: 20+ kana, score under
withmeets_subs.CHECK_MIN), as a free stand-in for Gemini's retries → <work>/transcript_whisper_flagged.json.
"""
import argparse
import importlib.util
import json
import time
from pathlib import Path

import mlx.core as mx
import numpy as np


ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("lives", nargs="+", help="wm-<yyyymmdd> live ids")
ap.add_argument("--gpu", action="store_true", help="Metal (from a terminal; not inside the Claude Code sandbox)")
ap.add_argument("--force", action="store_true", help="redo streams whose output exists")
ap.add_argument("--flagged", action="store_true", help="only the chunks check_audit.json flags → transcript_whisper_flagged.json")
opts = ap.parse_args()
gpu, force, flagged = opts.gpu, opts.force, opts.flagged
if not gpu:
    mx.set_default_device(mx.cpu)
import mlx_whisper  # noqa: E402

spec = importlib.util.spec_from_file_location("wms", Path(__file__).resolve().parent / "withmeets_subs.py")
wms = importlib.util.module_from_spec(spec)
spec.loader.exec_module(wms)


def write_atomic(path: Path, text: str) -> None:
    """Write under a temporary name, then rename: a stop mid-write leaves no half file that a rerun would skip."""
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text)
    tmp.replace(path)


def transcribe(live_id: str) -> None:
    work, live = wms.WORK / live_id, wms.ROOT / "public/assets/live" / live_id
    out = work / ("transcript_whisper_flagged.json" if flagged else "transcript_whisper.json")
    windows = []
    if flagged:
        audit = work / "check_audit.json"
        if not audit.exists():
            print(f"{live_id}: no check_audit.json", flush=True)
            return
        windows = [[w["start"], w["end"]] for w in json.loads(audit.read_text())["windows"]
                   if w["chars"] >= wms.CHECK_MIN_CHARS and w["score"] < wms.CHECK_MIN]
    if out.exists() and not force:
        done = (json.loads(out.read_text()).get("metadata") or {}).get("windows", []) if flagged else None
        # a flagged run is redone when the audit has since flagged chunks it didn't cover
        if not flagged or all(any(abs(a - c) < 1 and abs(b - d) < 1 for c, d in done) for a, b in windows):
            print(f"{live_id}: done already", flush=True)
            return
    work.mkdir(parents=True, exist_ok=True)
    audio = live / "audio.m4a"
    speech = wms.speech_mask(audio, work / "speech.npy")
    title = json.loads((live / "index.json").read_text()).get("title", "")
    cast = [wms.JA_NAMES[c] for c in wms.characters(live_id) if c in wms.JA_NAMES]
    prompt = "、".join(["蓮ノ空女学院スクールアイドルクラブ", *cast, "With×MEETS", title])
    x = wms.pcm16k(audio)
    regions = [list(r) for r in wms.speech_regions(speech, gap=0.5, max_seconds=28)]
    if flagged:
        regions = [r for r in regions if any(r[0] < b + 2 and r[1] > a - 2 for a, b in windows)]
        if not regions:
            print(f"{live_id}: no speech in the flagged chunks", flush=True)
            write_atomic(out, json.dumps({"segments": [], "words": [], "metadata": {"backend": "whisper", "windows": windows}}))
            return
    print(f"{live_id}: {len(regions)} regions, {sum(b - a for a, b in regions):.0f} s of speech; prompt {prompt}", flush=True)
    segs, t0 = [], time.time()
    for a, b in regions:
        off = max(0.0, a - 0.2)
        r = mlx_whisper.transcribe(x[int(off * 16000):int((b + 0.2) * 16000)], path_or_hf_repo="mlx-community/whisper-large-v3-mlx",
                                   language="ja", initial_prompt=prompt, condition_on_previous_text=False,
                                   word_timestamps=True, no_speech_threshold=0.6, compression_ratio_threshold=2.0)
        for s in r["segments"]:
            text = s["text"].strip()
            if not text:
                continue
            st, en = round(s["start"] + off, 2), round(s["end"] + off, 2)
            words = [{"word": w["word"], "start_time": round(w["start"] + off, 2), "end_time": round(w["end"] + off, 2),
                      "speaker": None} for w in s.get("words") or []]
            segs.append({"text": text, "start_time": st, "end_time": en, "speaker": None, "kind": "segment",
                         "words": words or [{"word": text, "start_time": st, "end_time": en, "speaker": None}],
                         "no_speech_prob": round(s.get("no_speech_prob", 0), 3), "avg_logprob": round(s.get("avg_logprob", 0), 3)})
    doc = {"segments": segs, "words": [w for s in segs for w in s["words"]],
           "metadata": {"backend": "whisper", "model": "whisper-large-v3", "prompt": prompt,
                        **({"windows": windows} if flagged else {})}}
    write_atomic(out, json.dumps(doc, ensure_ascii=False))
    print(f"{live_id}: {len(segs)} segments in {time.time() - t0:.0f} s ({'GPU' if gpu else 'CPU'})", flush=True)


for live_id in opts.lives:
    transcribe(live_id)
