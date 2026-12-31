#!/usr/bin/env python3
"""Japanese + English subtitles for With×MEETS streams in the choreo viewer, via a subtitling CLI.

The subtitler, a separate tool that isn't part of this repo (its checkout is SUBTITLER_DIR, its command
SUBTITLER_CMD), does the speech work; this script feeds it one stream at a
time and turns its output into live/<id>/subs.json. Per stream (work files in
.inspect-tmp/withmeets-subs/<id>/):
  1. index.json, audio.m4a and lip/ from public/assets/live/<id>/, fetched from the bucket if missing
  2. speaker_map.toml: every character on the stream (live_index.json `characters`, which includes
     members on the call without a 3D model), named as the characters themselves with no `character`
     field, so the subtitler doesn't frame them as voice actors appearing as themselves
  3. <subtitler> transcribe --backend gemini --gemini-model gemini-3.8-flash (cast list and the
     hasu/withmeets profile's vocabulary in the prompt) → transcript.json. With GEMINI_API_KEY in
     the subtitler's .env it runs on the Gemini API (a paid key: the free tier's 20 requests a day can't do a
     batch) instead of Vertex AI; on a used-up quota or prepaid credit the batch stops starting streams,
     and a rerun resumes (finished chunks are checkpointed). On wm-20250529 Flash matched gemini-4-carbon on speech (0.80 similarity per 30 s,
     names as often right) but made up dialogue over music, which step 4 drops.
  3b. check: SenseVoice (sherpa-onnx, CPU) transcribes the VAD's speech again, and each Gemini chunk is
     scored by how much of its text SenseVoice heard too (CHECK_MIN). Gemini also makes up whole chunks
     over speech, mostly a stream's opening minute: a chunk under CHECK_MIN is transcribed again, kept if
     a retry passes or repeats the first try, else replaced by SenseVoice's lines → check.json
     (--audit only scores the transcribed streams, changing nothing)
  4. who is speaking (Gemini's own labels are poor: on wm-20250529 a voice classifier trained on them
     sided with the lip sync on 77% of the lines they disagreed on). Per segment, the first of:
       a. the recording's lip sync (alst_export.py --faces: A, I, U, E, O per member at ~30 Hz, from
          each member's voice), when one member's mouth clearly moves most (LIP_MIN, LIP_RATIO);
       b. a voice classifier (sherpa-onnx CAM++ + ERes2NetV2 fingerprints, the models the
          subtitler uses, logistic regression) trained on the segments the lip sync
          settles beyond doubt (LIP_STRICT), when it is VOICE_P sure: 99% right on held-out
          lip-settled segments of wm-20250529;
       c. the lip sync's leading member by a smaller margin (LIP_LOOSE);
       d. Gemini's label.
     Characters on the call without a 3D model get voice training lines from Gemini's labels where
     every avatar's mouth is still. Streams with no 3D member keep Gemini's labels.
     Before that, lines in 20 s stretches with almost no speech (Silero VAD) are dropped as made up,
     and a line said in unison (returned once per voice) is kept once.
     → transcript_lip.json, before format so the line grouping and the translator use the result.
  5. <subtitler> format → translate (--llm-provider claude-cli) → postprocess → report (report.html)
  6. subs.json: {version, source, cues: [{s, e, c, ja, en, r?}]} (seconds of archive video = audio time;
     c = character id or null; r = a backchannel such as うん), and `"subs": "subs.json"` in index.json

Stages whose output exists are skipped (Gemini and the translator also resume mid-stage), so a
failed run is rerun as is; --redo <stage> reruns a stage and everything after it.

Usage (from a worktree off origin/main):
  uv run --group subs scripts/withmeets_subs.py wm-20250529 [...] | --all  [--jobs 3] [--until format]
      [--subtitler DIR --subtitler-cmd NAME] [--upload]
The claude-cli translator can't run inside a Claude Code session (its sandbox doesn't nest): run the
translate stage from a terminal. With --jobs N each stream logs to its work folder's run.log.
Uploading puts subs.json and index.json in the bucket and refreshes src/assetVersions.ts (commit it).
"""
from __future__ import annotations

import argparse
import difflib
import functools
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import threading
import time
import unicodedata
import zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import r2  # noqa: E402

WORK = ROOT / ".inspect-tmp" / "withmeets-subs"
STAGES = ["transcribe", "check", "lip", "format", "translate", "postprocess", "report", "subs"]

# Cost guard for transcription. Prices per 1M tokens: Gemini 3.8 Flash on the Gemini API's paid tier
# (December 2026 promo; $1.50 / $7.50 from 2027-01-01). Flash used 136k input and 77k output tokens
# per audio hour on the Vertex tests (wm-20250529, wm-20251115): $0.39 per hour.
PRICE_IN, PRICE_OUT = 0.75, 3.75
EXPECTED_PER_HOUR = 0.39
COST_LOG = WORK / "costs.jsonl"

# Character id → (English name, colour). Colours as src/live/memberColors.ts; Sachi has none there.
CHARACTERS = {
    1011: ("Sachi Ogami", "#c8a0d8"),
    1021: ("Kozue Otomune", "#68be8d"),
    1022: ("Tsuzuri Yugiri", "#ba2636"),
    1023: ("Megumi Fujishima", "#e5a1c3"),
    1031: ("Kaho Hinoshita", "#f8b500"),
    1032: ("Sayaka Murano", "#5383c3"),
    1033: ("Rurino Osawa", "#e7609e"),
    1041: ("Ginko Momose", "#a2d7dd"),
    1042: ("Kosuzu Kachimachi", "#fad764"),
    1043: ("Hime Anyoji", "#9d8de2"),
    1051: ("Izumi Katsuragi", "#1ebecd"),
    1052: ("Ceras Yanagida Lilienfeld", "#f08a5d"),
}
# Their names in Japanese (Whisper's prompt, the correction brief's cast)
JA_NAMES = {1011: "大賀美沙知", 1021: "乙宗梢", 1022: "夕霧綴理", 1023: "藤島慈", 1031: "日野下花帆", 1032: "村野さやか",
            1033: "大沢瑠璃乃", 1041: "百生吟子", 1042: "徒町小鈴", 1043: "安養寺姫芽", 1051: "桂城泉",
            1052: "セラス 柳田 リリエンフェルト"}

# Speaker attribution. A member's lip activity over a segment is her mean mouth opening (strongest
# vowel) divided by her own 90th percentile over the stream, since members' lip sync runs at different
# levels. (min, ratio): the top member takes the segment when she reaches min and beats the runner-up
# by ratio. Measured on wm-20250529 against the voice classifier: (0.25, 1.5) covers 62% of segments
# at 96% agreement, (0.15, 1.2) 82% at 91%.
LIP_HZ = 30
LIP_MIN, LIP_RATIO = 0.25, 1.5
LIP_STRICT = (0.4, 2.5)  # voice training labels
LIP_LOOSE = (0.15, 1.2)
LIP_SILENT = 0.2
LIP_NORM_FLOOR = 0.1  # mouth opening (0-1) a member's 90th percentile is never taken below  # every avatar below this: someone without one may be talking
VOICE_P = 0.7
VOICE_MIN_SECONDS = 1.0  # fingerprints of shorter lines are unreliable (57% vs 94%, voice_speaker_check.py)
VOICE_MODELS = ["3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx",
                "3dspeaker_speech_eres2netv2_sv_zh-cn_16k-common.onnx"]
VOICE_MODEL_URL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/"
# Silero VAD (sherpa-onnx): a segment is dropped when the 20 s around it hold under NO_SPEECH_MIN speech.
# Gemini 3.8 Flash wrote 2.5 minutes of dialogue nobody spoke over wm-20250529's waiting music (wrong
# honorifics, a sign-off as AFTER began); all 39 of those lines sat in stretches with no speech at all.
VAD_MODEL = "silero_vad.onnx"
VAD_MODEL_URL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx"
NO_SPEECH_PAD = 10.0
NO_SPEECH_MIN = 0.15
# Streams nobody appears in 3D in have no lip sync. Their speakers come from a voice bank: the lines
# the lip sync settles beyond doubt in every other stream (LIP_STRICT, >= VOICE_MIN_SECONDS), at most
# VOICE_BANK_CAP per member per stream. Leave-one-stream-out on 53 streams with avatars it named 96%
# of held-out lip-settled lines (98% at p >= 0.7; 98% with 2 members, 92% with 4 or more), where
# Gemini's labels agreed with it on 39-88% of the avatar-less streams' lines.
VOICE_BANK = WORK / "voice_bank.npz"
VOICE_BANK_CAP = 150
# the subtitler's cached voice models (SUBTITLER_VOICE_MODELS), else a local copy
VOICE_MODEL_DIRS = [*([Path(os.environ["SUBTITLER_VOICE_MODELS"])] if os.environ.get("SUBTITLER_VOICE_MODELS") else []),
                    ROOT / ".inspect-tmp/voice_models"]
# Gemini also makes up dialogue over speech: on wm-20251218 its chunk 2/29 (59-119 s) is a minute of talk
# nobody said (12月14日, colds, 始まりました 46 s early) while the members introduce themselves. The check
# stage transcribes the VAD's speech again with SenseVoice (sherpa-onnx, CPU) and scores each Gemini chunk
# by how much of its text, in kana, SenseVoice heard too. A chunk under CHECK_MIN is transcribed again
# (CHECK_RETRIES times); if Gemini keeps failing, SenseVoice's lines take its place.
ASR_MODEL = "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17"
ASR_MODEL_URL = f"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/{ASR_MODEL}.tar.bz2"
ASR_MAX_SECONDS = 15.0  # SenseVoice decodes one VAD region at a time; longer runs of speech are cut here
CHECK_MIN = 0.3
CHECK_MIN_CHARS = 20  # a chunk with less of Gemini's text than this (in kana) isn't scored
CHECK_RETRIES = 2
CHECK_SAME = 0.6  # a retry this close to the first try, both ways, is Gemini hearing the same thing again
# With Whisper as the retry, a chunk both fail keeps Gemini's lines only when they're repetitive (kana compressed
# by zlib this many times or more): songs, chants, tongue twisters and laughs measured 4.5-32, Gemini's made-up
# talk 2.3-2.8 (all flagged chunks of the 2026-12-20 audit; wm-20260124's made-up talk over laughter 2.46).
CHECK_REPETITIVE = 3.5
# Whisper large-v3 (scripts/withmeets_whisper.py, the free transcriber when there's no Gemini credit; 2026-12-20).
# On wm-20251218 it made nothing up over speech but missed a tenth of what Flash caught (recall against
# SenseVoice 0.82 vs 0.90) and, as usual for Whisper, wrote things over music and laughter. Over the 38 MRS
# streams it transcribed (14,907 lines), the suspects: 206 stock sign-offs (ご視聴ありがとうございました), 65
# the prompt's words echoed back, 369 at avg logprob under -1 (English fragments, garbage), 335 likely no
# speech, 28 loops. Members really say some of these, so a suspect line is dropped only when SenseVoice didn't
# hear it: 166 stock, 3 echoes, 248 low-confidence and 52 no-speech lines dropped (2026-12-21), 61 loops cut.
WHISPER_STOCK = re.compile(r"ご視聴|ご覧いただき|チャンネル登録|字幕")
WHISPER_LOW_LOGPROB = -1.0
WHISPER_NO_SPEECH = 0.6
WHISPER_LOOP = re.compile(r"(.{1,3}?)\1{4,}")  # one sound repeated past 4 times (うううう…, フフフフ…)


class CostGuard(Exception):
    """Transcription costs more than expected or would pass the budget: stop the batch."""


class DailyQuota(Exception):
    """The Gemini API key's requests-per-day cap (or its prepaid credit) is used up: stop starting
    streams; rerun once it resets."""


def run(cmd: list, log: Path | None = None, **kw) -> subprocess.CompletedProcess:
    """Run a command, echoing it (into `log` when given). The subtitler runs from its checkout: it
    finds profiles/ and .env there."""
    line = "+ " + " ".join(str(c) for c in cmd)
    if log is None:
        print(line, flush=True)
        return subprocess.run([str(c) for c in cmd], check=True, **kw)
    with log.open("a") as out:
        out.write(line + "\n")
        out.flush()
        start = out.tell()
        r = subprocess.run([str(c) for c in cmd], stdout=out, stderr=subprocess.STDOUT, **kw)
    if r.returncode:
        with log.open("rb") as f:  # only this command's output: the log keeps earlier runs too
            f.seek(start)
            tail = f.read().decode(errors="replace")[-4000:]
        if "daily request quota" in tail or "prepaid credit" in tail:
            raise DailyQuota()
        raise subprocess.CalledProcessError(r.returncode, cmd)
    return r


def fetch(live_id: str, live_dir: Path) -> None:
    """index.json, audio.m4a and lip/ from the bucket, for whatever isn't cached locally."""
    live_dir.mkdir(parents=True, exist_ok=True)
    # each written under a temporary name and moved into place whole, so a failed run leaves nothing a later one skips
    for name in ("index.json", "audio.m4a"):
        if not (live_dir / name).exists():
            tmp = live_dir / f".{name}.part"
            tmp.write_bytes(r2.get_decoded(f"live/{live_id}/{name}"))
            tmp.replace(live_dir / name)
    index = json.loads((live_dir / "index.json").read_text())
    if index.get("members") and not (live_dir / "lip").exists():
        tmp = live_dir / ".lip.part"
        shutil.rmtree(tmp, ignore_errors=True)
        tmp.mkdir()
        for o in r2.list_objects(f"live/{live_id}/lip/"):
            (tmp / o.key.rsplit("/", 1)[-1]).write_bytes(r2.get_decoded(o.key))
        tmp.rename(live_dir / "lip")


def characters(live_id: str) -> list[int]:
    """Everyone on the stream: live_index.json's `characters` (3D members and voice-only guests)."""
    lives = json.loads((ROOT / "public/data/live_index.json").read_text())["lives"]
    for live in lives:
        if (live.get("viewer") or {}).get("id") == live_id:
            return list(live["characters"])
    raise SystemExit(f"{live_id} isn't in public/data/live_index.json")


def write_speaker_map(cids: list[int], path: Path) -> None:
    lines = []
    for slot, cid in enumerate(cids, 1):
        name, color = CHARACTERS[cid]
        lines += [f'[speakers."{name}"]', f'name = "{name}"', f'color = "{color}"', f"slot = {slot}", ""]
    path.write_text("\n".join(lines))


def read_lip(live_dir: Path) -> dict[int, tuple[np.ndarray, np.ndarray]]:
    """lip/chunk_NNNN.bin (alst_export.py write_faces) → {character id: (times, mouth A..Close 0–1)}."""
    parts: dict[int, list] = {}
    for f in sorted((live_dir / "lip").glob("chunk_*.bin")):
        b = f.read_bytes()
        if b[:4] != b"LLL1":
            raise ValueError(f"{f}: not a lip chunk")
        _, members = struct.unpack_from("<HH", b, 4)
        o = 8
        for _ in range(members):
            cid, _, n = struct.unpack_from("<HHI", b, o)
            o += 8
            t = np.frombuffer(b, "<f4", n, o)
            o += 4 * n
            m = np.frombuffer(b, "u1", n * 6, o).reshape(n, 6) / 255.0
            o = (o + 6 * n + 3) & ~3
            parts.setdefault(cid, []).append((t, m))
    out = {}
    for cid, chunks in parts.items():
        t = np.concatenate([c[0] for c in chunks])
        m = np.concatenate([c[1] for c in chunks])
        order = np.argsort(t, kind="stable")
        out[cid] = (t[order], m[order])
    return out


def lip_activity(lip: dict, duration: float) -> dict[int, np.ndarray]:
    """Per member, mouth opening on a LIP_HZ grid, normalised by her 90th percentile over the frames she
    has data for (floored at LIP_NORM_FLOOR, so a member who barely talks doesn't have her lip noise
    blown up to look like speech)."""
    grid = np.arange(int(duration * LIP_HZ) + 1) / LIP_HZ
    act = {}
    for cid, (t, m) in lip.items():
        mouth = m[:, :5].max(1)
        a = np.interp(grid, t, mouth, left=0, right=0)
        act[cid] = a / max(float(np.percentile(mouth, 90)), LIP_NORM_FLOOR)
    return act


def lip_pick(scores: dict[str, float], mn: float, ratio: float) -> str | None:
    ranked = sorted(((v, k) for k, v in scores.items()), reverse=True)
    if not ranked:
        return None
    best, name = ranked[0]
    second = ranked[1][0] if len(ranked) > 1 else 0.0
    return name if best >= mn and best >= ratio * second else None


def voice_models() -> list[Path]:
    for d in VOICE_MODEL_DIRS:
        if all((d / m).exists() for m in VOICE_MODELS):
            return [d / m for m in VOICE_MODELS]
    d = VOICE_MODEL_DIRS[-1]
    d.mkdir(parents=True, exist_ok=True)
    for m in VOICE_MODELS:
        if not (d / m).exists():
            run(["curl", "-L", "--fail", "-o", d / m, VOICE_MODEL_URL + m])
    return [d / m for m in VOICE_MODELS]


def pcm16k(audio: Path) -> np.ndarray:
    """The stream's audio as 16 kHz mono float samples."""
    pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", str(audio), "-ac", "1", "-ar", "16000", "-f", "s16le", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(pcm, np.int16).astype(np.float32) / 32768


def fingerprints(audio: Path, spans: list[tuple[float, float]], cache: Path) -> np.ndarray:
    """Unit voice embeddings (both models concatenated) per span, cached by span."""
    import sherpa_onnx

    sr = 16000
    store = dict(np.load(cache)) if cache.exists() else {}
    keys = [f"{a:.2f}|{b:.2f}" for a, b in spans]
    missing = list({k: sp for k, sp in zip(keys, spans) if k not in store}.items())
    if missing:
        print(f"fingerprinting {len(missing)} segments …", flush=True)
        x = pcm16k(audio)
        parts: dict[str, list] = {k: [] for k, _ in missing}
        for model in voice_models():
            ext = sherpa_onnx.SpeakerEmbeddingExtractor(sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(model), num_threads=4))
            for k, (a, b) in missing:
                st = ext.create_stream()
                st.accept_waveform(sr, x[int(a * sr):int(b * sr)])
                st.input_finished()
                v = np.array(ext.compute(st), dtype=np.float32)
                parts[k].append(v / np.linalg.norm(v))
        store.update({k: np.concatenate(v) for k, v in parts.items()})
        np.savez(cache, **store)
    return np.stack([store[k] for k in keys])


def speech_mask(audio: Path, cache: Path) -> np.ndarray:
    """Silero VAD over the stream: True per 10 ms frame with speech (cached)."""
    if cache.exists():
        return np.load(cache)
    import sherpa_onnx

    model = next((d / VAD_MODEL for d in VOICE_MODEL_DIRS if (d / VAD_MODEL).exists()), None)
    if model is None:
        model = VOICE_MODEL_DIRS[-1] / VAD_MODEL
        model.parent.mkdir(parents=True, exist_ok=True)
        run(["curl", "-L", "--fail", "-o", model, VAD_MODEL_URL])
    sr = 16000
    x = pcm16k(audio)
    cfg = sherpa_onnx.VadModelConfig()
    cfg.silero_vad.model = str(model)
    cfg.silero_vad.threshold = 0.5
    cfg.silero_vad.min_silence_duration = 0.25
    cfg.silero_vad.min_speech_duration = 0.25
    cfg.sample_rate = sr
    vad = sherpa_onnx.VoiceActivityDetector(cfg, buffer_size_in_seconds=60)
    speech = np.zeros(len(x) // 160 + 1, bool)

    def drain() -> None:
        while not vad.empty():
            seg = vad.front
            speech[seg.start // 160:(seg.start + len(seg.samples)) // 160] = True
            vad.pop()

    w = cfg.silero_vad.window_size
    for i in range(0, len(x) - w, w):
        vad.accept_waveform(x[i:i + w])
        drain()
    vad.flush()
    drain()
    tmp = cache.with_name(cache.name + ".tmp")
    with tmp.open("wb") as f:  # renamed when complete: a stopped run leaves no half cache behind
        np.save(f, speech)
    tmp.replace(cache)
    return speech


def has_speech(seg: dict, speech: np.ndarray) -> bool:
    """Whether the 20 s around a segment hold enough speech for it to be real (see NO_SPEECH_MIN)."""
    a = max(0, int((seg["start_time"] - NO_SPEECH_PAD) * 100))
    b = int((seg["end_time"] + NO_SPEECH_PAD) * 100)
    return speech[a:b].mean() >= NO_SPEECH_MIN


_asr_lock = threading.Lock()


def asr_model() -> Path:
    with _asr_lock:  # --jobs: one download
        return _asr_model()


def _asr_model() -> Path:
    for d in VOICE_MODEL_DIRS:
        if (d / ASR_MODEL / "model.int8.onnx").exists():
            return d / ASR_MODEL
    d = VOICE_MODEL_DIRS[-1]
    d.mkdir(parents=True, exist_ok=True)
    archive = d / f"{ASR_MODEL}.tar.bz2"
    run(["curl", "-L", "--fail", "-o", archive, ASR_MODEL_URL])
    run(["tar", "xjf", archive, "-C", d])
    archive.unlink()
    return d / ASR_MODEL


def speech_regions(speech: np.ndarray, gap: float = 0.3, max_seconds: float = ASR_MAX_SECONDS) -> list[tuple[float, float]]:
    """The VAD's speech as (start, end) seconds: runs closer than `gap` joined, up to max_seconds each
    (a longer run is split into pieces of that length)."""
    edges = np.flatnonzero(np.diff(np.concatenate([[0], speech.astype(np.int8), [0]])))
    runs = [(a / 100, b / 100) for a, b in zip(edges[::2], edges[1::2])]
    out: list[list[float]] = []
    for a, b in runs:
        if out and a - out[-1][1] < gap and b - out[-1][0] <= max_seconds:
            out[-1][1] = b
        else:
            out.append([a, b])
    return [(t, min(b, t + max_seconds)) for a, b in out for t in np.arange(a, b, max_seconds)]


def sense_voice(audio: Path, speech: np.ndarray, cache: Path) -> list[dict]:
    """SenseVoice's text for each speech region, [{start_time, end_time, text}] (cached)."""
    if cache.exists():
        return json.loads(cache.read_text())
    import sherpa_onnx

    model = asr_model()
    rec = sherpa_onnx.OfflineRecognizer.from_sense_voice(model=str(model / "model.int8.onnx"), tokens=str(model / "tokens.txt"),
                                                         language="ja", use_itn=True, num_threads=4)
    sr = 16000
    x = pcm16k(audio)
    regions = speech_regions(speech)
    out = []
    for i in range(0, len(regions), 32):
        batch = regions[i:i + 32]
        streams = []
        for a, b in batch:
            st = rec.create_stream()
            st.accept_waveform(sr, x[int(a * sr):int(b * sr)])
            streams.append(st)
        rec.decode_streams(streams)
        out += [{"start_time": round(a, 2), "end_time": round(b, 2), "text": st.result.text.strip()}
                for (a, b), st in zip(batch, streams) if st.result.text.strip()]
    cache.write_text(json.dumps(out, ensure_ascii=False))
    return out


_kks = None


@functools.lru_cache(maxsize=4096)
def kana(text: str) -> str:
    """Hiragana reading with punctuation and spaces removed, for comparing two transcripts."""
    global _kks
    if _kks is None:
        import pykakasi

        _kks = pykakasi.kakasi()
    hira = "".join(p["hira"] for p in _kks.convert(unicodedata.normalize("NFKC", text)))
    return re.sub(r"[^\wー]|_", "", hira).lower()


def repetitiveness(text: str) -> float:
    """How many times zlib compresses the text's kana: songs, chants and laughs repeat, conversation doesn't."""
    k = kana(text).encode()
    return len(k) / len(zlib.compress(k, 9)) if k else 0.0


def heard_share(gemini: str, other: str) -> float:
    """How much of Gemini's text (in kana) the other transcript also has, 0-1."""
    g, o = kana(gemini), kana(other)
    if not g:
        return 1.0
    m = difflib.SequenceMatcher(None, g, o, autojunk=False)
    return sum(b.size for b in m.get_matching_blocks()) / len(g)


def chunk_windows(log: Path, duration: float) -> list[tuple[float, float]]:
    """The Gemini chunks of the stream's full transcription, from run.log (the last full run; transcriptions
    of a part, the check's retries, don't count); 60 s windows where it has none."""
    windows: list[tuple[float, float]] = []
    full = False
    for line in (log.read_text(errors="replace").splitlines() if log.exists() else []):
        m = re.search(r"transcription planned \d+ chunk\(s\) across ([\d.]+)s", line)
        if m:
            full = float(m.group(1)) >= 0.9 * duration
            if full:
                windows = []
            continue
        m = re.search(r"Gemini chunk \d+/\d+ \[([\d.]+)s - ([\d.]+)s\] starting \(attempt 1/", line)
        if m and full:
            windows.append((float(m.group(1)), float(m.group(2))))
    # a resumed run logs the chunks it loaded from checkpoints without their times: cover gaps with 60 s windows
    out, t = [], 0.0
    for a, b in sorted(set(windows)) + [(duration, duration)]:
        out += [(g, min(g + 60.0, a)) for g in np.arange(t, a, 60.0) if a - g > 1.0]
        if b > a:
            out.append((a, b))
        t = max(t, b)
    return out


def score_window(segs: list[dict], other: list[dict], a: float, b: float) -> dict:
    """Gemini's heard lines in [a, b) against the other transcript's."""
    mid = lambda s: (s["start_time"] + s["end_time"]) / 2
    g = "".join(s["text"] for s in segs if a <= mid(s) < b)
    o = "".join(s["text"] for s in other if a - 2 <= mid(s) < b + 2)  # a VAD region can straddle the edge
    return {"start": a, "end": b, "chars": len(kana(g)), "score": round(heard_share(g, o), 3), "gemini": g, "other": o}


def check_transcript(live_id: str, transcript: Path, live_dir: Path, work: Path, retry=None,
                     retries: int = CHECK_RETRIES, retry_name: str = "gemini", fallback: str = "sensevoice") -> dict:
    """Score each Gemini chunk against SenseVoice and transcribe the ones under CHECK_MIN again
    (`retry(a, b, n)` returns a transcript path for [a, b], or None when it has nothing for that chunk: the
    chunk is kept as it is); splices the replacements into the transcript
    (the first run's kept as transcript_gemini.json). Without `retry` only scores (--audit): nothing is
    written but SenseVoice's cache. fallback: when no retry passes, "sensevoice" (its lines) or "keep" (the chunk
    as it is when repetitive, CHECK_REPETITIVE: with Whisper as the retry, both failing is mostly singing Gemini got
    right; else SenseVoice's lines). Returns what it found."""
    audio = live_dir / "audio.m4a"
    speech = speech_mask(audio, work / "speech.npy")
    other = sense_voice(audio, speech, work / "sensevoice.json")
    original = work / "transcript_gemini.json"
    if retry is not None and not original.exists():
        original.write_bytes(transcript.read_bytes())
    doc = json.loads((original if original.exists() else transcript).read_text())
    duration = float(json.loads((live_dir / "index.json").read_text()).get("duration") or 0)
    heard = lambda segs: [s for s in segs if has_speech(s, speech)]
    mid = lambda s: (s["start_time"] + s["end_time"]) / 2
    report = {"windows": [], "replaced": []}
    segs = doc["segments"]
    for a, b in chunk_windows(work / "run.log", duration):
        w = score_window(heard(segs), other, a, b)
        report["windows"].append({k: w[k] for k in ("start", "end", "chars", "score")})
        if w["chars"] < CHECK_MIN_CHARS or w["score"] >= CHECK_MIN:
            continue
        fix = {"start": a, "end": b, "score": w["score"], "gemini": w["gemini"], "sensevoice": w["other"], "tries": []}
        if retry is None:
            report["replaced"].append(fix)
            continue
        new = None
        for n in range(1, retries + 1):
            path = retry(a, b, n)
            if path is None:
                new, fix["by"] = [s for s in segs if a <= mid(s) < b], "unchecked"
                break
            cand = [s for s in json.loads(path.read_text())["segments"] if a <= mid(s) < b]
            cw = score_window(heard(cand), other, a, b)
            fix["tries"].append({"score": cw["score"], "chars": cw["chars"], "text": cw["gemini"]})
            if cw["chars"] < CHECK_MIN_CHARS or cw["score"] >= CHECK_MIN:  # passes, or hears next to nothing
                new, fix["by"] = cand, retry_name if cand else "dropped"
                break
            # made-up talk differs every time (wm-20251218's waiting music: three tries, three conversations);
            # Gemini hearing the same again means SenseVoice is the one that misheard (a short, noisy line)
            if heard_share(w["gemini"], cw["gemini"]) >= CHECK_SAME and heard_share(cw["gemini"], w["gemini"]) >= CHECK_SAME:
                new, fix["by"] = [s for s in segs if a <= mid(s) < b], "gemini-again" if retry_name == "gemini" else f"{retry_name} agrees"
                break
        if new is None and fallback == "keep" and repetitiveness(w["gemini"]) >= CHECK_REPETITIVE:
            new, fix["by"] = [s for s in segs if a <= mid(s) < b], "kept"
        if new is None:
            new = [{"text": s["text"], "start_time": s["start_time"], "end_time": s["end_time"], "speaker": None,
                    "words": [{"word": s["text"], "start_time": s["start_time"], "end_time": s["end_time"], "speaker": None}],
                    "kind": "segment", "asr": "sensevoice"} for s in other if a <= mid(s) < b]
            fix["by"] = "sensevoice" if new else "dropped"
        segs = [s for s in segs if not a <= mid(s) < b] + new
        report["replaced"].append(fix)
        print(f"{live_id}: {a:.1f}-{b:.1f} s scored {w['score']:.2f}, replaced by {fix['by']}", flush=True)
    if retry is None:
        return report
    segs.sort(key=lambda s: s["start_time"])
    doc["segments"] = segs
    doc["words"] = [wd for s in segs for wd in s.get("words") or []]
    transcript.write_text(json.dumps(doc, ensure_ascii=False))
    return report


def clean_whisper(segs: list[dict], other: list[dict], prompt: str) -> tuple[list[dict], dict]:
    """Whisper's segments without what it makes up: a stock sign-off, the prompt's words echoed back, a line under
    WHISPER_LOW_LOGPROB or over WHISPER_NO_SPEECH is dropped unless SenseVoice heard half of it within 2 s; a loop
    is cut to 4 repeats. Returns the kept segments and counts."""
    echo = {p.strip() for p in prompt.split("、") if p.strip()}
    parts = lambda t: [p.strip("！!。？? ") for p in re.split(r"[、,]", t) if p.strip("！!。？? ")]
    kept, stats = [], {"kept": 0, "looped": 0}
    for seg in segs:
        text = WHISPER_LOOP.sub(lambda m: m.group(1) * 4, seg["text"]).strip()
        why = ("stock" if WHISPER_STOCK.search(text) else
               "echo" if parts(text) and all(p in echo for p in parts(text)) else
               "low-confidence" if seg.get("avg_logprob", 0) < WHISPER_LOW_LOGPROB else
               "no-speech" if seg.get("no_speech_prob", 0) > WHISPER_NO_SPEECH else None)
        if why:
            near = "".join(o["text"] for o in other
                           if o["start_time"] < seg["end_time"] + 2 and o["end_time"] > seg["start_time"] - 2)
            if heard_share(text, near) < 0.5:
                stats[why] = stats.get(why, 0) + 1
                continue
        if text != seg["text"]:
            stats["looped"] += 1
            seg = {**seg, "text": text, "words": [{"word": text, "start_time": seg["start_time"],
                                                   "end_time": seg["end_time"], "speaker": None}]}
        kept.append(seg)
    stats["kept"] = len(kept)
    return kept, stats


def apply_corrections(segs: list[dict], path: Path) -> tuple[list[dict], int]:
    """corrections.json ({"<start, 2 decimals>": new text, or null to drop}, written by a reader comparing the
    lines with the stream's cast): text only, never timing. Returns the segments and how many changed."""
    if not path.exists():
        return segs, 0
    fixes = json.loads(path.read_text())
    out, n = [], 0
    for seg in segs:
        key = f'{seg["start_time"]:.2f}'
        if key not in fixes:
            out.append(seg)
            continue
        n += 1
        if fixes[key]:
            out.append({**seg, "text": fixes[key], "words": [{"word": fixes[key], "start_time": seg["start_time"],
                                                              "end_time": seg["end_time"], "speaker": None}]})
    return out, n


def whisper_transcript(live_dir: Path, work: Path, flagged: bool = False) -> dict:
    """transcript_whisper.json (or _flagged.json), cleaned and corrected, as a transcript the subtitler reads
    (backend "whisperx": segments become the first lines)."""
    src = work / ("transcript_whisper_flagged.json" if flagged else "transcript_whisper.json")
    if not src.exists():
        raise FileNotFoundError(f"{src.name} missing: run scripts/withmeets_whisper.py {'--flagged ' if flagged else ''}{live_dir.name}")
    doc = json.loads(src.read_text())
    audio = live_dir / "audio.m4a"
    other = sense_voice(audio, speech_mask(audio, work / "speech.npy"), work / "sensevoice.json")
    segs, stats = clean_whisper(doc["segments"], other, (doc.get("metadata") or {}).get("prompt", ""))
    segs, stats["corrected"] = apply_corrections(segs, work / ("corrections_flagged.json" if flagged else "corrections.json"))
    return {"segments": segs, "words": [w for seg in segs for w in seg["words"]],
            "metadata": {"backend": "whisperx", "language": "ja", "model": "whisper-large-v3", "cleaned": stats,
                         **({"windows": (doc.get("metadata") or {}).get("windows", [])} if flagged else {})}}


def build_voice_bank() -> Path:
    """VOICE_BANK from every stream with 3D members whose speakers step already ran."""
    index = json.loads((ROOT / "public/data/live_index.json").read_text())["lives"]
    ids = [v["id"] for v in (x.get("viewer") for x in index) if v and v["id"].startswith("wm-")]
    X, y, src = [], [], []
    for sid in ids:
        work = WORK / sid
        stats, emb_path = work / "speakers.json", work / "voice_embeddings.npz"
        if not stats.exists() or json.loads(stats.read_text()).get("note") or not emb_path.exists():
            continue
        emb = np.load(emb_path)
        per: dict[str, int] = {}
        for seg in json.loads((work / "transcript_lip.json").read_text())["segments"]:
            if seg["end_time"] - seg["start_time"] < VOICE_MIN_SECONDS or not seg.get("lip"):
                continue
            name = lip_pick(seg["lip"], *LIP_STRICT)
            key = f'{seg["start_time"]:.2f}|{seg["end_time"]:.2f}'
            if name and key in emb.files and per.get(name, 0) < VOICE_BANK_CAP:
                per[name] = per.get(name, 0) + 1
                X.append(emb[key])
                y.append(name)
                src.append(sid)
    np.savez(VOICE_BANK, X=np.array(X), y=np.array(y), src=np.array(src))
    print(f"voice bank: {len(y)} lines from {len(set(src))} streams", flush=True)
    return VOICE_BANK


def bank_labels(live_id: str, cids: list[int], segs: list[dict], audio: Path, work: Path) -> dict[str, tuple[str, float]]:
    """Speaker and confidence per >= VOICE_MIN_SECONDS segment ("start|end") from the voice bank, trained
    on the stream's cast in the other streams; also saved to voice_bank_labels.json."""
    from sklearn.linear_model import LogisticRegression

    bank = np.load(VOICE_BANK)
    cast = [CHARACTERS[c][0] for c in cids]
    use = np.isin(bank["y"], cast) & (bank["src"] != live_id)
    if len(set(bank["y"][use])) < 2:
        return {}
    long = [seg for seg in segs if seg["end_time"] - seg["start_time"] >= VOICE_MIN_SECONDS]
    if not long:
        return {}
    E = fingerprints(audio, [(seg["start_time"], seg["end_time"]) for seg in long], work / "voice_embeddings.npz")
    clf = LogisticRegression(max_iter=3000, class_weight="balanced").fit(bank["X"][use], bank["y"][use])
    P = clf.predict_proba(E)
    labels = {f'{seg["start_time"]:.2f}|{seg["end_time"]:.2f}': (str(clf.classes_[p.argmax()]), round(float(p.max()), 3))
              for seg, p in zip(long, P)}
    (work / "voice_bank_labels.json").write_text(json.dumps(labels, ensure_ascii=False))
    return labels


def attribute(transcript: Path, out: Path, live_dir: Path, cids: list[int], work: Path,
              drop_songs: bool = False) -> dict:
    """Speaker per transcript segment (lip sync, then voice, then Gemini); returns how each was decided.
    drop_songs (concert profiles): drop lines inside the index's song timelines."""
    doc = json.loads(transcript.read_text())
    segs = doc["segments"]
    stats: dict = {"segments": len(segs), "by": {}, "agree_gemini": 0, "examples": []}
    # write_subs relabels from these: only a fresh voice-bank run below may leave them
    (work / "voice_bank_labels.json").unlink(missing_ok=True)
    # lines in long stretches without speech (waiting music) are made up
    speech = speech_mask(live_dir / "audio.m4a", work / "speech.npy")
    heard, dropped = [], []
    for seg in segs:
        (heard if has_speech(seg, speech) else dropped).append(seg)
    stats["no_speech_dropped"] = len(dropped)
    stats["no_speech_examples"] = [f'{s["start_time"]:.1f} {s["text"][:30]}' for s in dropped[:40]]
    segs = heard
    # concerts: Gemini transcribes the songs as (misheard) lyrics. A song runs from its timeline to the next
    # one (the index has no end times), so talk after a song with no talk timeline of its own is lost too.
    index = json.loads((live_dir / "index.json").read_text())
    if drop_songs:
        timelines = sorted(index.get("timelines") or [], key=lambda t: t["start"])
        ends = [t["start"] for t in timelines[1:]] + [float(index.get("duration") or 0)]
        songs = [(t["start"], end) for t, end in zip(timelines, ends) if t.get("kind") == "song"]
        heard, sung = [], []
        for seg in segs:
            mid = (seg["start_time"] + seg["end_time"]) / 2
            (sung if any(a <= mid < b for a, b in songs) else heard).append(seg)
        stats["song_dropped"] = len(sung)
        stats["song_examples"] = [f'{s["start_time"]:.1f} {s["text"][:30]}' for s in sung[:40]]
        segs = heard
    # a line said in unison comes back once per voice: keep one (the first)
    kept = []
    for seg in sorted(segs, key=lambda s: s["start_time"]):
        same = [k for k in kept[-6:] if k["text"] == seg["text"]
                and min(k["end_time"], seg["end_time"]) - max(k["start_time"], seg["start_time"])
                >= 0.5 * min(k["end_time"] - k["start_time"], seg["end_time"] - seg["start_time"])]
        if same:
            same[0]["end_time"] = max(same[0]["end_time"], seg["end_time"])
            continue
        kept.append(seg)
    stats["unison_dropped"] = len(segs) - len(kept)
    stats["segments"] = len(kept)
    doc["segments"] = segs = kept
    if not segs or not index.get("members") or not (live_dir / "lip").exists():
        stats["note"] = "no 3D members: Gemini's labels kept"
        names = [CHARACTERS[c][0] for c in cids]
        if len(names) == 1:
            for seg in segs:
                seg["speaker"] = names[0]
            stats["note"] = "no 3D members, one speaker"
        elif VOICE_BANK.exists():
            labels = bank_labels(live_dir.name, cids, segs, live_dir / "audio.m4a", work)
            for seg in segs:
                name, p = labels.get(f'{seg["start_time"]:.2f}|{seg["end_time"]:.2f}', (None, 0.0))
                by = "voice-bank" if name and p >= VOICE_P else "gemini"
                stats["by"][by] = stats["by"].get(by, 0) + 1
                if by == "voice-bank" and name != seg.get("speaker"):
                    seg["gemini_speaker"] = seg.get("speaker")
                    seg["speaker"] = name
            stats["note"] = "no 3D members: voice bank"
        for seg in segs:
            for wd in seg.get("words") or []:
                wd["speaker"] = seg.get("speaker")
        doc["words"] = [wd for seg in segs for wd in seg.get("words") or []]
        out.write_text(json.dumps(doc, ensure_ascii=False))
        return stats
    act = lip_activity(read_lip(live_dir), max(s["end_time"] for s in segs) + 1)
    name_of = {cid: CHARACTERS[cid][0] for cid in cids}
    avatars = {name_of[c] for c in act if c in name_of}
    for seg in segs:
        a = int(seg["start_time"] * LIP_HZ)
        b = max(int(seg["end_time"] * LIP_HZ), a + 1)
        seg["lip"] = {name_of[c]: round(float(v[a:b].mean()), 3) for c, v in act.items() if c in name_of}

    # voice classifier, trained on lip-settled segments (+ Gemini's voice-only characters)
    long = [i for i, s in enumerate(segs) if s["end_time"] - s["start_time"] >= VOICE_MIN_SECONDS]
    train = {}
    for i in long:
        s = segs[i]
        name = lip_pick(s["lip"], *LIP_STRICT)
        if name is None and s.get("speaker") in set(name_of.values()) - avatars and max(s["lip"].values(), default=0.0) < LIP_SILENT:
            name = s["speaker"]
        if name:
            train[i] = name
    voice: dict[int, tuple[str, float]] = {}
    if len(train) >= 30 and len(set(train.values())) >= 2:
        from sklearn.linear_model import LogisticRegression

        X = fingerprints(live_dir / "audio.m4a", [(segs[i]["start_time"], segs[i]["end_time"]) for i in long],
                         work / "voice_embeddings.npz")
        row = {i: r for r, i in enumerate(long)}
        clf = LogisticRegression(max_iter=3000, class_weight="balanced")
        clf.fit(X[[row[i] for i in train]], [train[i] for i in train])
        P = clf.predict_proba(X)
        for i in long:
            p = P[row[i]]
            voice[i] = (str(clf.classes_[p.argmax()]), float(p.max()))
        stats["voice_trained_on"] = {n: list(train.values()).count(n) for n in sorted(set(train.values()))}

    # One voice can't say two things at once: longest first, a segment that mostly overlaps one already
    # decided ("うんうん" under someone's sentence, crosstalk) is decided without that speaker, whose
    # mouth is moving there for her own line.
    order = sorted(range(len(segs)), key=lambda i: segs[i]["start_time"] - segs[i]["end_time"])
    decided: list[int] = []
    for i in order:
        seg = segs[i]
        gemini = seg.get("speaker")
        a, b = seg["start_time"], seg["end_time"]
        busy = {segs[j]["speaker"] for j in decided
                if min(b, segs[j]["end_time"]) - max(a, segs[j]["start_time"]) >= 0.5 * (b - a)}
        lip = {k: v for k, v in seg["lip"].items() if k not in busy}
        v_name = voice[i][0] if i in voice and voice[i][1] >= VOICE_P else None
        others = sorted(((v, k) for k, v in lip.items()), reverse=True)
        picks = [("lip", lip_pick(lip, LIP_MIN, LIP_RATIO)),
                 ("voice", v_name if v_name not in busy else None),
                 ("lip-loose", lip_pick(lip, *LIP_LOOSE)),
                 ("gemini", gemini if gemini not in busy else None),
                 ("lip-other", others[0][1] if others else None)]
        by, name = next(((k, v) for k, v in picks if v), ("gemini", gemini))
        decided.append(i)
        stats["by"][by] = stats["by"].get(by, 0) + 1
        seg["speaker_by"] = by
        if name == gemini:
            stats["agree_gemini"] += 1
            continue
        if len(stats["examples"]) < 25:
            stats["examples"].append(f'{seg["start_time"]:7.1f} {gemini} → {name} ({by}): {seg["text"][:40]}')
        seg["gemini_speaker"] = gemini
        seg["speaker"] = name
        for w in seg.get("words") or []:
            w["speaker"] = name
    doc["words"] = [w for seg in segs for w in seg.get("words") or []]
    out.write_text(json.dumps(doc, ensure_ascii=False))
    return stats


# Backchannels (うん, はい, うーん …): a third of all cues. Marked "r" in subs.json so the viewer can drop
# the ones that play under someone else's line; on their own they're often an answer and stay.
BACKCHANNEL = re.compile(r"(うん|ううん|ん|はい|ええ|ああ|あ|へえ|へ|ふん|ふふ|ほう|お|おお|わあ|あは|は|ね|そう)+")


# Official English song titles and spellings Gemini writes by sound (data_cache, committed).
SONG_TITLES = ROOT / "data_cache/hasu_song_titles.json"
_songs: list[tuple[str, str, bool]] | None = None
_heard: dict[str, str] = {}


def _norm(t: str) -> str:
    return unicodedata.normalize("NFKC", t).lower().replace(" ", "").replace("\u3000", "")


def _loose(t: str) -> str:
    """For finding a title in the Japanese: also ignore ! ? and ・ (ファンファーレ！ is ファンファーレ！！！, 全方位キュン is 全方位キュン♡)."""
    return re.sub(r"[!?・･.,~〜♡♥★☆]", "", _norm(t))


def song_keys() -> list[tuple[str, str, bool]]:
    """(normalised Japanese title or misheard spelling, official English, is a mishearing), longest first."""
    global _songs
    if _songs is None:
        d = json.loads(SONG_TITLES.read_text())
        _heard.update(d["asr_spellings"])
        keys = [(_loose(k), v, False) for k, v in d["titles"].items()]
        keys += [(_loose(k), d["titles"][jp], True) for k, jp in d["asr_spellings"].items()]
        _songs = sorted((k for k in keys if len(k[0]) >= 3), key=lambda k: -len(k[0]))
    return _songs


def fix_song_title_ja(ja: str) -> str:
    """Put the official Japanese title in place of a known mishearing (アイズミー -> アイドゥーミー！)."""
    song_keys()
    for heard, jp in _heard.items():
        ja = ja.replace(heard, jp)
    return ja


def fix_song_title(ja: str, en: str) -> str:
    """When the Japanese names a song and the English doesn't use its official title, replace the quoted
    title closest to it ("Aimai Mayday," -> "I My Mayday,"). Only for a title in 『』/「」 in the Japanese,
    a known mishearing, or an English quote that is plainly the title garbled ("Hajimari no Haoto"): plain
    words that happen to be a title (ドドド, a drumroll, is "Do! Do! Do!") mustn't overwrite whatever the
    English quotes. Lines without a quoted title are left alone."""
    nja = _loose(ja)
    hit = next(((k, v, heard) for k, v, heard in song_keys() if k in nja), None)
    if hit is None:
        return en
    key, official, heard = hit
    quoted = re.search(r"[『「][^』」]*" + re.escape(key) + r"[^』」]*[』」]", nja)
    if _norm(official) in _norm(en):
        return en
    # the text between every two neighbouring quote marks (a line can open with a stray one)
    marks = [i for i, ch in enumerate(en) if ch == '"']
    spans = [(a + 1, b) for a, b in zip(marks, marks[1:]) if 2 <= b - a - 1 <= 60]
    if not spans:
        return en
    score = lambda sp: difflib.SequenceMatcher(None, _norm(en[sp[0]:sp[1]]), _norm(official)).ratio()
    a, b = max(spans, key=score)
    # without 『』 or a known mishearing, only an English quote that is plainly a garbled form of the title
    if not (heard or quoted) and score((a, b)) < 0.55:
        return en
    # several quotes: the one like the title; a lone one from a mishearing is the title however it's spelled
    if score((a, b)) < (0.25 if heard and len(spans) == 1 else 0.35 if len(spans) > 1 else 0.2):
        return en
    trail = re.search(r"[,.]*$", en[a:b]).group(0)
    return en[:a] + official + trail + en[b:]


def is_backchannel(ja: str) -> bool:
    return bool(BACKCHANNEL.fullmatch(re.sub(r"[、。！？!?ー〜…\s]", "", ja)))


def speaker_for(cue: dict, segs: list[tuple[float, float, str]]) -> str | None:
    """The speaker of the labelled segment that is the same line as the cue (overlap at least half their
    combined span). A short line inside someone else's longer one has no fingerprint of its
    own and keeps its speaker: it's usually another member reacting."""
    best, best_iou = None, 0.5
    for a, b, name in segs:
        inter = min(cue["end_time"], b) - max(cue["start_time"], a)
        if inter <= 0:
            continue
        iou = inter / (max(cue["end_time"], b) - min(cue["start_time"], a))
        if iou >= best_iou:
            best, best_iou = name, iou
    return best


def carry_split_ja(cues: list[dict]) -> int:
    """A long line the subtitler splits (ids cue-N-1, cue-N-2, cue-N-2-1 …: one speaker) keeps its English
    per part, but the Japanese can stay whole in the first part and leave the rest empty (393 of 44,415 cues
    over the 85 streams, 2026-12-16). An empty part with English shows the part before it's Japanese, or,
    when no part kept any, the parts' words (Gemini's words are whole lines: in all 345 split lines that kept
    their Japanese, the words joined are that Japanese). Returns the cues filled."""
    groups: dict[tuple[str, str | None], list[dict]] = {}
    for cue in cues:
        m = re.match(r"cue-\d+(?=-)", cue.get("id") or "")
        if m:
            groups.setdefault((m.group(0), cue.get("speaker")), []).append(cue)
    filled = 0
    for parts in groups.values():
        if all((p.get("source_text") or "").strip() for p in parts):
            continue
        words = "".join(w.get("word") or "" for p in parts for w in p.get("words") or []).strip()
        prev = ""
        for p in sorted(parts, key=lambda p: p["start_time"]):
            ja = (p.get("source_text") or "").strip()
            en = (p.get("final_text") or p.get("translated_text") or "").strip()
            if not ja and en and (prev or words):
                p["source_text"] = prev or words
                filled += 1
            prev = (p.get("source_text") or "").strip() or prev
    return filled


def write_subs(postprocessed: Path, out: Path, cids: list[int], source: dict, work: Path | None = None) -> int:
    doc = json.loads(postprocessed.read_text())
    cid_of = {CHARACTERS[c][0]: c for c in cids}
    # a lip stage redone after formatting changed speakers without retranslating: take cue speakers from
    # its segments, then from the voice-bank labels (streams translated before those existed). Only then:
    # crosstalk and repeated backchannels make the match ambiguous for ~0.2% of cues.
    attributed: dict[str, list[tuple[float, float, str]]] = {}
    lip, formatted = (work / "transcript_lip.json", work / "formatted.json") if work is not None else (None, None)
    if lip and lip.exists() and formatted.exists() and lip.stat().st_mtime > formatted.stat().st_mtime:
        for seg in json.loads(lip.read_text())["segments"]:
            if seg.get("speaker"):
                attributed.setdefault(_norm(seg.get("text", "")), []).append((seg["start_time"], seg["end_time"], seg["speaker"]))
    every = [x for v in attributed.values() for x in v]
    labelled: list[tuple[float, float, str]] = []
    if work is not None and (work / "voice_bank_labels.json").exists():
        for key, label in json.loads((work / "voice_bank_labels.json").read_text()).items():
            name, p = (label["speaker"], label["p"]) if isinstance(label, dict) else label
            if p >= VOICE_P:
                a, b = key.split("|")
                labelled.append((float(a), float(b), name))
    carry_split_ja(doc["cues"])
    cues = []
    for cue in doc["cues"]:
        if attributed:  # the segment with the cue's words (crosstalk overlaps several), else the nearest
            cue["speaker"] = (speaker_for(cue, attributed.get(_norm(cue.get("source_text") or ""), []))
                              or speaker_for(cue, every) or cue.get("speaker"))
        if labelled:
            cue["speaker"] = speaker_for(cue, labelled) or cue.get("speaker")
        ja = (cue.get("source_text") or "").strip()
        en = (cue.get("final_text") or cue.get("translated_text") or "").strip()
        if not ja and not en:
            continue
        en = fix_song_title(ja, en)
        ja = fix_song_title_ja(ja)
        item = {"s": round(cue["start_time"], 2), "e": round(cue["end_time"], 2),
                "c": cid_of.get(cue.get("speaker")), "ja": ja, "en": en.replace("\\N", "\n")}
        if is_backchannel(ja):
            item["r"] = True
        cues.append(item)
    cues.sort(key=lambda c: (c["s"], c["e"]))
    out.write_text(json.dumps({"version": 1, "source": source, "cues": cues}, ensure_ascii=False, separators=(",", ":")))
    return len(cues)


_cost_lock = threading.Lock()
BATCH_START = time.time()  # the cost guard counts this run's transcriptions, not the log's whole history


def logged_costs() -> list[dict]:
    if not COST_LOG.exists():
        return []
    return [json.loads(line) for line in COST_LOG.read_text().splitlines() if line.strip()]


def account(live_id: str, transcript: Path, live_dir: Path, a: argparse.Namespace) -> None:
    """Price a fresh transcription from the tokens Gemini reported, log it, and stop the batch when the
    streams so far cost over a.max_ratio times the estimate per audio hour (after a.check_after of
    them) or the total reaches a.budget."""
    usage = (json.loads(transcript.read_text()).get("metadata") or {}).get("usage") or {}
    hours = float(json.loads((live_dir / "index.json").read_text()).get("duration") or 0) / 3600
    # chunks loaded from older checkpoints carry no token counts: price only the share that was billed
    # (chunks are ~60 s, so a stream has about duration/60 of them)
    if usage.get("uncounted_chunks"):
        hours *= max(0.1, 1 - usage["uncounted_chunks"] / max(1.0, hours * 60))
    cost = (usage.get("prompt", 0) * a.price_in + (usage.get("output", 0) + usage.get("thoughts", 0)) * a.price_out) / 1e6
    with _cost_lock:
        entry = {"live": live_id, "model": a.gemini_model, "hours": round(hours, 3), "usd": round(cost, 4),
                 "at": round(time.time()), **usage}
        with COST_LOG.open("a") as f:
            f.write(json.dumps(entry) + "\n")
        runs = [c for c in logged_costs() if c.get("model") == a.gemini_model and c.get("at", 0) >= BATCH_START - 1]
        total = sum(c["usd"] for c in runs)
        rate = total / (sum(c["hours"] for c in runs) or 1e-9)
        note = f" ({usage['uncounted_chunks']} chunks from checkpoints not counted)" if usage.get("uncounted_chunks") else ""
        print(f"{live_id}: transcription ${cost:.3f} for {hours:.2f} h (${cost / max(hours, 1e-9):.2f}/h); "
              f"this run ${total:.2f} for {len(runs)} streams, ${rate:.2f}/h vs ${a.expected_per_hour:.2f}/h expected{note}",
              flush=True)
        if len(runs) >= a.check_after and rate > a.max_ratio * a.expected_per_hour:
            raise CostGuard(f"COST WARNING: ${rate:.2f} per audio hour over {len(runs)} streams, "
                            f"{rate / a.expected_per_hour:.1f}x the ${a.expected_per_hour:.2f} expected. Batch stopped.")
        if total >= a.budget:
            raise CostGuard(f"COST WARNING: ${total:.2f} spent reaches the ${a.budget:.2f} budget. Batch stopped.")


def is_whisper(transcript: Path) -> bool:
    return ((json.loads(transcript.read_text()).get("metadata") or {}).get("model") or "").startswith("whisper")


def process(live_id: str, a: argparse.Namespace, subtitler_dir: Path, log: Path | None) -> bool:
    """Run one stream's stages; True when its subs.json exists."""
    subtitler = ["uv", "run", "--project", subtitler_dir, a.subtitler_cmd]
    say = (lambda m: print(m, flush=True))
    live_dir = ROOT / "public/assets/live" / live_id
    work = WORK / live_id
    work.mkdir(parents=True, exist_ok=True)
    fetch(live_id, live_dir)
    cids = characters(live_id)
    smap = work / "speaker_map.toml"
    write_speaker_map(cids, smap)
    audio = live_dir / "audio.m4a"
    f = {s: work / n for s, n in [("transcribe", "transcript.json"), ("check", "check.json"), ("lip", "transcript_lip.json"),
                                  ("format", "formatted.json"), ("translate", "translated.json"),
                                  ("postprocess", "postprocessed.json"), ("report", "report.html"),
                                  ("subs", live_dir / "subs.json")]}
    redo = STAGES.index(a.redo) if a.redo else len(STAGES)
    asr = a.asr or ("whisper" if f["transcribe"].exists() and is_whisper(f["transcribe"]) else "gemini")
    if f["transcribe"].exists() and is_whisper(f["transcribe"]) != (asr == "whisper"):
        redo = 0  # --asr names the other transcriber than the one the transcript came from
    for i, stage in enumerate(STAGES):
        if f[stage].exists() and i < redo:
            if stage == a.until:
                break
            continue
        if log is not None:
            say(f"{live_id}: {stage}")
        if stage == "transcribe" and asr == "whisper":
            tdoc = whisper_transcript(live_dir, work)
            f["transcribe"].write_text(json.dumps(tdoc, ensure_ascii=False))
            (work / "transcript_gemini.json").unlink(missing_ok=True)  # a Gemini run's copy and retries
            for old in (work / "retry").glob("*.json"):
                old.unlink()
            say(f"{live_id}: Whisper transcript, {tdoc['metadata']['cleaned']}")
        elif stage == "transcribe":
            run(subtitler + ["transcribe", audio, "--backend", "gemini", "--gemini-model", a.gemini_model,
                           "--profile", a.profile, "--speaker-map", smap, "--out", f["transcribe"]], log, cwd=subtitler_dir)
            account(live_id, f["transcribe"], live_dir, a)
            (work / "transcript_gemini.json").unlink(missing_ok=True)  # the check's copy of the old one
            for old in (work / "retry").glob("*.json"):  # and its retries of the old one's chunks
                old.unlink()
        elif stage == "check" and is_whisper(f["transcribe"]):
            # the check is for Gemini's made-up chunks; Whisper's inventions are cleaned when its transcript is read
            f["check"].write_text(json.dumps({"skipped": "Whisper transcript"}))
        elif stage == "check" and a.retry_source == "whisper":
            wdoc = whisper_transcript(live_dir, work, flagged=True)
            flagged, covered = wdoc["segments"], wdoc["metadata"]["windows"]

            speech = speech_mask(audio, work / "speech.npy")

            def retry(start: float, end: float, n: int) -> Path | None:
                # Whisper ran only where an earlier audit flagged: a chunk it never heard keeps Gemini's lines,
                # unless the chunk holds no speech at all (Whisper would have had nothing to transcribe there)
                silent = not speech[max(0, int((start - 2) * 100)):int((end + 2) * 100)].any()
                if not silent and not any(abs(start - a0) < 1 and abs(end - b0) < 1 for a0, b0 in covered):
                    return None
                out = work / "retry" / f"{start:.1f}-{end:.1f}_whisper.json"
                out.parent.mkdir(exist_ok=True)
                mid = lambda s: (s["start_time"] + s["end_time"]) / 2
                out.write_text(json.dumps({"segments": [{**s, "asr": "whisper"} for s in flagged if start <= mid(s) < end]},
                                          ensure_ascii=False))
                return out
            report = check_transcript(live_id, f["transcribe"], live_dir, work, retry, retries=1, retry_name="whisper",
                                      fallback="keep")
            f["check"].write_text(json.dumps(report, ensure_ascii=False, indent=1))
            say(f"{live_id}: {len(report['replaced'])} of {len(report['windows'])} chunks under {CHECK_MIN}, "
                f"now from {', '.join(x['by'] for x in report['replaced']) or 'nothing'} (Whisper as the retry)")
        elif stage == "check":
            def retry(start: float, end: float, n: int) -> Path:
                # not priced by the cost guard: a minute of audio is about half a cent
                out = work / "retry" / f"{start:.1f}-{end:.1f}_{n}.json"
                if not out.exists():
                    out.parent.mkdir(exist_ok=True)
                    run(subtitler + ["transcribe", audio, "--backend", "gemini", "--gemini-model", a.gemini_model,
                                   "--profile", a.profile, "--speaker-map", smap, "--start", f"{start:.2f}",
                                   "--end", f"{end:.2f}", "--out", out], log, cwd=subtitler_dir)
                return out
            report = check_transcript(live_id, f["transcribe"], live_dir, work, retry)
            f["check"].write_text(json.dumps(report, ensure_ascii=False, indent=1))
            say(f"{live_id}: {len(report['replaced'])} of {len(report['windows'])} chunks under {CHECK_MIN}, "
                f"now from {', '.join(x['by'] for x in report['replaced']) or 'nothing'}")
        elif stage == "lip":
            stats = attribute(f["transcribe"], f["lip"], live_dir, cids, work, drop_songs=a.profile.endswith("feslive"))
            (work / "speakers.json").write_text(json.dumps(stats, ensure_ascii=False, indent=1))
            say(f"{live_id}: {stats['segments']} segments ({stats.get('no_speech_dropped', 0)} dropped as no speech, "
                f"{stats.get('song_dropped', 0)} as sung, "
                f"{stats['unison_dropped']} unison duplicates); speakers by {stats['by']} {stats.get('note', '')}")
        elif stage == "format":
            run(subtitler + ["format", f["lip"], "--profile", a.profile, "--speaker-map", smap,
                           "--json-out", f["format"], "--out", work / "original.ass"], log, cwd=subtitler_dir)
        elif stage == "translate":
            run(subtitler + ["translate", f["format"], "--profile", a.profile, "--speaker-map", smap,
                           "--llm-provider", a.translator, "--chunk-size", "40", "--save-log",
                           "--out", f["translate"], "--ass-out", work / "translated.ass"], log, cwd=subtitler_dir)
        elif stage == "postprocess":
            run(subtitler + ["postprocess", f["translate"], "--profile", a.profile, "--speaker-map", smap,
                           "--out", f["postprocess"], "--ass-out", work / "final.ass"], log, cwd=subtitler_dir)
        elif stage == "report":
            title = json.loads((live_dir / "index.json").read_text()).get("title", "")
            run(subtitler + ["report", work / "original.ass", work / "final.ass", "--out", f["report"],
                           "--video", audio, "--title", f"{live_id} {title}"], log, cwd=subtitler_dir)
        elif stage == "subs":
            tdoc = json.loads(f["transcribe"].read_text())
            asr = (tdoc.get("metadata") or {}).get("model")
            for other_asr in sorted({seg.get("asr") for seg in tdoc["segments"]} - {None}):  # chunks the check replaced
                asr = f"{asr} + {other_asr}"
            source = {"asr": asr, "mt": a.translator, "auto": True}
            n = write_subs(f["postprocess"], f["subs"], cids, source, work)
            index_path = live_dir / "index.json"
            index = json.loads(index_path.read_text())
            if index.get("subs") != "subs.json":
                index["subs"] = "subs.json"
                index_path.write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")))
            say(f"{live_id}: wrote {n} cues to {f['subs'].relative_to(ROOT)}")
        if stage == a.until:
            break
        redo = min(redo, i + 1)  # what follows was made from this stage's old output
    return f["subs"].exists()


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("lives", nargs="*", help="wm-<yyyymmdd> live ids")
    ap.add_argument("--all", action="store_true", help="every With×MEETS stream the viewer plays (live_index.json)")
    ap.add_argument("--jobs", type=int, default=1, help="streams at once (each logs to its work folder's run.log)")
    ap.add_argument("--subtitler", type=Path, default=os.environ.get("SUBTITLER_DIR"),
                    help="the subtitling CLI's checkout (SUBTITLER_DIR)")
    ap.add_argument("--subtitler-cmd", default=os.environ.get("SUBTITLER_CMD"),
                    help="its command name inside that checkout (SUBTITLER_CMD)")
    ap.add_argument("--profile", default="hasu/withmeets")
    ap.add_argument("--gemini-model", default="gemini-3.8-flash",
                    help="transcription model; with GEMINI_API_KEY set it runs on the Gemini API (use a paid key)")
    ap.add_argument("--translator", default="claude-cli", help="the subtitler's --llm-provider for translation")
    ap.add_argument("--price-in", type=float, default=PRICE_IN, help="USD per 1M input tokens (cost guard)")
    ap.add_argument("--price-out", type=float, default=PRICE_OUT, help="USD per 1M output + thinking tokens")
    ap.add_argument("--expected-per-hour", type=float, default=EXPECTED_PER_HOUR, help="USD per audio hour expected")
    ap.add_argument("--max-ratio", type=float, default=1.5, help="stop when the cost per hour passes this x expected")
    ap.add_argument("--check-after", type=int, default=2, help="streams transcribed before the ratio check applies")
    ap.add_argument("--budget", type=float, default=20.0, help="stop once this run has spent this much (USD) on transcription")
    ap.add_argument("--redo", choices=STAGES, help="rerun this stage and the ones after it")
    ap.add_argument("--until", choices=STAGES, default="subs", help="stop after this stage")
    ap.add_argument("--upload", action="store_true", help="upload subs.json + index.json, refresh assetVersions.ts")
    ap.add_argument("--voice-bank", action="store_true",
                    help="first rebuild the voice bank from the streams with 3D members (for the ones without)")
    ap.add_argument("--asr", choices=["gemini", "whisper"],
                    help="transcriber: Gemini, or Whisper's transcript_whisper.json (scripts/withmeets_whisper.py), cleaned; "
                         "default: whichever made the stream's transcript (Gemini for a new stream)")
    ap.add_argument("--retry-source", choices=["gemini", "whisper"], default="gemini",
                    help="what the check compares a flagged Gemini chunk with: a new Gemini try, or Whisper's (--flagged) lines")
    ap.add_argument("--audit", action="store_true",
                    help="only score the transcribed streams' chunks against SenseVoice (check_audit.json); change nothing")
    a = ap.parse_args()
    if a.voice_bank:
        build_voice_bank()
    lives = list(a.lives)
    if a.all:
        index = json.loads((ROOT / "public/data/live_index.json").read_text())["lives"]
        lives += [v["id"] for v in (x.get("viewer") for x in index) if v and v["id"].startswith("wm-") and v["id"] not in lives]
    if not lives:
        ap.error("name some live ids or pass --all")
    if a.audit:
        for live_id in lives:
            work = WORK / live_id
            if not (work / "transcript.json").exists():
                print(f"{live_id}: not transcribed", flush=True)
                continue
            report = check_transcript(live_id, work / "transcript.json", ROOT / "public/assets/live" / live_id, work)
            (work / "check_audit.json").write_text(json.dumps(report, ensure_ascii=False, indent=1))
            scores = sorted(w["score"] for w in report["windows"] if w["chars"] >= CHECK_MIN_CHARS)
            print(f"{live_id}: {len(report['replaced'])} of {len(report['windows'])} chunks under {CHECK_MIN} "
                  f"(lowest {', '.join(f'{x:.2f}' for x in scores[:3])})", flush=True)
        return
    if not a.subtitler or not a.subtitler_cmd:
        ap.error("set --subtitler/--subtitler-cmd (or SUBTITLER_DIR/SUBTITLER_CMD)")
    subtitler_dir = Path(a.subtitler).expanduser().resolve()
    # the hasu profile's vocab ends with all 163 song titles: let Gemini see them (about +$0.07 per hour)
    os.environ.setdefault(f"{a.subtitler_cmd.upper()}_GEMINI_VOCAB_LIMIT", "250")

    done: list[str] = []
    failed: dict[str, str] = {}
    stop = threading.Event()

    def one(live_id: str) -> None:
        if stop.is_set():
            return
        # always logged per stream: the quota and credit stops read the command's output
        log = WORK / live_id / "run.log"
        log.parent.mkdir(parents=True, exist_ok=True)
        try:
            if process(live_id, a, subtitler_dir, log):
                done.append(live_id)
        except CostGuard as e:
            stop.set()
            failed[live_id] = str(e)
            print(f"{live_id}: {e}", flush=True)
        except DailyQuota:
            stop.set()
            failed[live_id] = "daily Gemini quota used up"
            print(f"{live_id}: daily Gemini quota used up; not starting more streams. Rerun tomorrow.", flush=True)
        except Exception as e:  # one stream's failure shouldn't stop the batch
            failed[live_id] = f"{type(e).__name__}: {e}"
            print(f"{live_id}: FAILED ({failed[live_id]})" + (f", see {log}" if log else ""), flush=True)

    if a.jobs > 1:
        with ThreadPoolExecutor(max_workers=a.jobs) as pool:
            list(pool.map(one, lives))
    else:
        for live_id in lives:
            one(live_id)
    print(f"{len(done)} of {len(lives)} streams have subs.json" + (f"; {len(failed)} failed: {failed}" if failed else ""))

    if a.upload and done:
        # index.json may have changed in the bucket since it was fetched (another export): take the
        # bucket's copy and add only "subs"
        for d in done:
            path = ROOT / "public/assets/live" / d / "index.json"
            current = json.loads(r2.get_decoded(f"live/{d}/index.json"))
            current["subs"] = "subs.json"
            path.write_text(json.dumps(current, ensure_ascii=False, separators=(",", ":")))
        run(["uv", "run", ROOT / "scripts/upload_assets.py", *[p for d in done for p in (f"live/{d}/subs.json", f"live/{d}/index.json")]])


if __name__ == "__main__":
    sys.exit(main())
