#!/usr/bin/env python3
"""Generate per-concert karaoke.json for Fes×LIVE concerts via vocal separation, CTC mora alignment,
and 30 Hz per-member lip-sync fusion.

Pipeline per song timeline in `public/assets/live/<live>/index.json`:
  1. Sample-accurately slice `audio.m4a` around [song.start - 5, song.end + 5] (output seek via
     ffmpeg so AAC encoder priming never shifts timing).
  2. Separate vocals (`demucs -n htdemucs_ft --two-stems=vocals`, cached in `.inspect-tmp/karaoke/`).
  3. Load 30 Hz per-member `lip/chunk_NNNN.bin` (A, I, U, E, O vowel channels + max opening) to:
       a. build a vocal-activity prior (suppressing non-blank CTC emissions during sustained
          instrumental/crowd-cheer silence),
       b. attribute solo / unit / full-group singers per line and detect clean mid-line handoffs,
       c. score alignment confidence against lip onset/offset and vowel channels.
  4. Run Japanese karaoke CTC forced alignment (`NextFire/mms-300m-ForcedAligner-karaoke-ja-Latn`,
     chunked 30 s windows stitched cleanly) with vectorized PyTorch Viterbi alignment.
  5. Apply fansub timing hygiene (0.40 s lead-in, 0.35 s lead-out, < 0.50 s gap linking) and write:
       - `public/assets/live/<live>/karaoke.json`
       - `public/assets/live/<live>/index.json` (`"karaoke": "karaoke.json"`)
       - `.inspect-tmp/karaoke/<live>/report.html` (QC review page with inline audio jump controls)

Usage:
  uv run --group karaoke scripts/karaoke_align.py fes-20260330 --songs 882 502
  uv run --group karaoke scripts/karaoke_align.py fes-20260330 --songs 882 --demucs-model htdemucs
"""
from __future__ import annotations

import argparse
import functools
import html
import json
import math
import re
import struct
import subprocess
import sys
import wave
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
LYRICS_DIR = ROOT / "data_cache" / "lyrics"
WORK_DIR = ROOT / ".inspect-tmp" / "karaoke"

DEFAULT_MODEL_ID = "NextFire/mms-300m-ForcedAligner-karaoke-ja-Latn"
SAMPLE_RATE = 16_000
LIP_STEP = 0.02  # 50 Hz grid matching wav2vec2/MMS 20 ms stride
LIP_NORM_FLOOR = 0.10  # matches withmeets_subs.py (0..1 scale; raw bytes are 0..100 -> 10.0)
LEAD_IN_S = 0.40
LEAD_OUT_S = 0.35
LINK_GAP_S = 0.50
MIN_MORA_DUR_S = 0.04
MAX_MORA_DUR_S = 2.20
VOCAL_SILENCE_DB = -40.0  # vocal stem this far below its 95th percentile is silence
VOCAL_SILENCE_MIN_S = 0.20
VOCAL_SILENCE_BOOST = 8.0

# Performances the wiki's lyrics don't fit, keyed by (live, songId, round(start)); checked 2026-12-16 (#139) against the
# vocal stem's level, lip/ and the aligner model's own greedy transcription of the stem (what it hears, as romaji):
#   "lines":   the wiki line indices this performance sings (the others never come).
#   "windows": wiki line index -> (t0, t1) on the audio.m4a clock that the line is sung inside.
#   "insert":  wiki line index -> [(ja, romaji, (t0, t1)), ...], lines the wiki leaves out, sung after that line.
#   "spread":  windowed wiki lines the aligner can't hear, spread over the vocal stem's voice inside their window.
# Dream Believers (502) and KEY of Like! (715) end on about 25 s of "la la la… na na na" that the wiki doesn't list; the
# aligner stretched the last lines over it (Dream Believers' "Dream Believers I believe!" 27 s late in three lives).
# The transcription hears that line, and KEY of Like!'s last two, right after the line before, before the "la"s start.
SONG_FIXES: dict[tuple[str, int, int], dict[str, Any]] = {
    # The music, vocals and lip/ stop at 801.0 s, in verse 2's キレイな情熱が好きだよと; it's sung again in full at 3341 s.
    ("fes-20251031", 502, 661): {"lines": range(0, 26)},
    # The 103期 performances (2026-12-22; in the setlist since #393): the transcription hears "…believers, I believe"
    # 4.4 s after つながろう's onset and the "la"s from 401.1, 2135.8 and 3010.0 s.
    ("fes-20240328", 502, 120): {"windows": {55: (395.8, 401.0)}},
    ("fes-20240229", 502, 1854): {"windows": {55: (2130.3, 2135.5)}},
    ("fes-20231030", 502, 2724): {"windows": {55: (3004.4, 3009.6)}},
    # The second 僕は僕を信じたい is sung through by 845.0 s ("shinjitai" from 842.6 s, the stem 7-12 dB down after it);
    # its い was thrown to 850.6 s, after six seconds of backing.
    ("fes-20240328", 503, 685): {"windows": {40: (840.9, 845.2)}},
    ("fes-20240429", 502, 2979): {"windows": {55: (3254.3, 3259.9)}},
    ("fes-20250126-2", 502, 1859): {"windows": {55: (2145.5, 2151.0)}},
    ("fes-20250330", 502, 2218): {"windows": {55: (2493.7, 2499.2)}},
    ("fes-20250430", 502, 3280): {"windows": {55: (3555.3, 3560.5)}},
    ("fes-20251031", 502, 3341): {"windows": {55: (3617.3, 3622.8)}},
    ("fes-20260330", 502, 3958): {"windows": {55: (4234.3, 4239.7)}},
    # ぜったい世界を is Megumi's solo, 夢中にする the three of them, then the "la"s.
    ("fes-20250126-2", 715, 303): {"windows": {31: (510.8, 514.0), 32: (513.6, 517.0)}},
    # 824–848 s is a spoken skit the wiki leaves out; 理屈じゃないよな… to 幸せものだ come before it, not stretched over
    # it, and どこまでも伸びてく階段 after it. Its words are ZuraMaru's (youtube.com/@ZuraMaru_5, Fanfare!!! video
    # YYfIjUm8XLI, 113.5-137 s, which this live sings at +710.1 s): their romaji, and their kanji but for two homophone
    # slips their romaji and English settle (聞く for 効く, 同期生きぎれ for 動悸息切れ) and Megumi's 可愛いな～, which
    # their romaji and English have as kawaii n~ma ("mwah"). The aligner's transcription of the live hears the same
    # words (2026-12-17).
    ("fes-20241028", 684, 709): {
        "windows": {
            22: (806.0, 810.6), 23: (810.3, 813.0), 24: (812.5, 817.0), 25: (816.5, 820.2), 26: (820.0, 823.5),
            27: (848.0, 853.6),
        },
        "insert": {26: [
            ("「めぐちゃん先輩、るりちゃん先輩、今日も可愛いな～」",
             "Megu-chan senpai, Ruri-chan senpai, kyou mo kawaii na~", (823.4, 828.8)),
            ("「そう、私は可愛い　んま～！！」", "Sou, watashi wa kawaii n~ma!!", (828.4, 832.8)),
            ("「うう…今までありがとうございました。」", "Uu... ima made arigatou gozaimashita", (832.4, 836.3)),
            ("「ひーひめっち！うわ、戻って来い！」", "Hi-Himecchi! Uwa, modotte koi!", (835.9, 839.3)),
            ("「推しは万病に効くと言いますが、動悸息切れ発熱」",
             "Oshi wa manbyou ni kiku to iimasu ga douki ikigire hatsunetsu", (838.9, 842.3)),
            ("「このままでは心臓がいくつあっても足りない！」",
             "Kono mama dewa shinzou ga ikutsu atte mo tarinai!", (841.9, 844.4)),
            ("「ミラパのアクスタがいくつあっても足りな～い！」",
             "Mira-pa! no akusuta ga ikutsu atte mo tarina~i!", (843.9, 847.4)),
        ]},
    },
    # "Let's enjoy summer time!" comes on its own 4 s after 私たちの夏だ, not squeezed onto its end, the second one
    # inside the voice at 2647.5-2648.7 s and the last after 「#Love you!」: ZuraMaru's Natsumeki Pain (104 Ver.) video
    # NPoTJp7UOFs shows them at 17-19 s, 82.5-84.5 s and 189.5-191.5 s, which this live sings at +2564.6 s (its parts
    # went to other members in the 105th version, so only its timing is used); the vocal stem has a quiet voice at
    # 2581.5-2583.0, 2647.3-2648.7 and 2754.0-2755.4 s, and the aligner hears "...joy sum..." in the first two.
    ("fes-20250829", 588, 2564): {
        "windows": {3: (2581.3, 2583.9), 19: (2646.8, 2649.4), 45: (2754.0, 2756.0)}, "spread": {3, 19, 45},
    },
    # The B.G.P. version's spoken part isn't the original's, which is all the wiki has (its lines 32-36, 「これまで何を
    # 捨てて…」 to 「今を生きよう」): the live speaks the seven lines ZuraMaru's Icy (B.G.P. Ver.) video yY2I8LHxNZY
    # shows at 123.5-142.5 s (this live at +1400.5 s), in their words; the aligner's transcription of the live hears
    # them ("…jibun no kokoro ni sunao ni", "…erabanakatta michi wa ano hi no jibun ga…", "jikan wa matte kurenai").
    # One window for all seven, the whole spoken part, so the aligner places the lines in it: the video's display times
    # start a line before it's spoken, and windows cut from them crushed 悩んでも into 0.16 s (27 of 124 morae at the
    # 0.04 s floor, 21 with one window, most of those devoiced vowels, ん, っ and repeats like 心's ko-ko).
    ("fes-20260330", 881, 1398): {
        "lines": [*range(0, 32), *range(37, 48)],
        "insert": {31: [
            ("「何も捨てなくて良い。いつだって自分の心に、素直に。」",
             "Nani mo sutenakute ii. Itsudatte jibun no kokoro ni, sunao ni.", (1523.6, 1543.4)),
            ("「でも…　それで選んだ道が間違いなら？」", "Demo... sore de eranda michi ga machigai nara?", (1523.6, 1543.4)),
            ("「ねぇ、その時、選ばなかった道は正解？」", "Nee, sono toki, erabanakatta michi wa seikai?", (1523.6, 1543.4)),
            ("「違う。選ばなかった道は、あの日の自分が選べなかった道」",
             "Chigau. Erabanakatta michi wa, ano hi no jibun ga erabenakatta michi", (1523.6, 1543.4)),
            ("「悩んでも、きっと意味は無い」", "Nayande mo, kitto imi wa nai", (1523.6, 1543.4)),
            ("「そう、意味は無い。行こう」", "Sou, imi wa nai. Ikou", (1523.6, 1543.4)),
            ("「時間は待ってくれない」", "Jikan wa matte kurenai", (1523.6, 1543.4)),
        ]},
    },
    # 欲張っていこう ends at the vocal dip at 849.7 s and the shouted 行こう！ follows (it was packed 2 s later).
    ("fes-20250126-2", 697, 597): {"windows": {61: (844.3, 849.8), 62: (849.6, 852.3)}},
}

MEMBER_NAMES = {
    1021: ("Kozue", "#68be8d"),
    1022: ("Tsuzuri", "#ba2636"),
    1023: ("Megumi", "#e5a1c3"),
    1031: ("Kaho", "#f8b500"),
    1032: ("Sayaka", "#5383c3"),
    1033: ("Rurino", "#e7609e"),
    1041: ("Ginko", "#a2d7dd"),
    1042: ("Kosuzu", "#fad764"),
    1043: ("Hime", "#9d8de2"),
    1051: ("Izumi", "#1ebecd"),
    1052: ("Ceras", "#f08a5d"),
}


def default_store() -> Path:
    """Resolve the shared local live store (main checkout's public/assets/live)."""
    direct = ROOT / "public" / "assets" / "live"
    if direct.exists():
        return direct.resolve()
    try:
        common = subprocess.run(
            ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
        return Path(common).parent / "public" / "assets" / "live"
    except Exception:
        return direct


# ---------------------------------------------------------------------------
# Lip-sync reading (5 vowel channels A/I/U/E/O + max opening per member)
# ---------------------------------------------------------------------------

def read_lip_window(
    live_dir: Path,
    chunk_seconds: float,
    t0: float,
    t1: float,
    step: float = LIP_STEP,
) -> tuple[np.ndarray, dict[int, np.ndarray], dict[int, np.ndarray]]:
    """Sample all members' lip-sync opening and 5-vowel (A, I, U, E, O) curves onto a uniform grid.

    Returns:
      grid: shape (T,) timestamps on audio.m4a clock
      openings: cid -> shape (T,) normalized opening in [0, 1+] (divided by member's 90th pct)
      vowels: cid -> shape (T, 5) raw A/I/U/E/O values in [0, 1]
    """
    n_steps = max(1, int(round((t1 - t0) / step)))
    grid = t0 + np.arange(n_steps, dtype=np.float64) * step
    raw_by_member: dict[int, list[tuple[np.ndarray, np.ndarray]]] = {}

    lip_dir = live_dir / "lip"
    c0 = max(0, int(t0 // chunk_seconds))
    c1 = int(math.ceil(t1 / chunk_seconds))
    for ci in range(c0, c1 + 1):
        p = lip_dir / f"chunk_{ci:04d}.bin"
        if not p.exists():
            continue
        b = p.read_bytes()
        o = 8
        count = struct.unpack_from("<H", b, 6)[0]
        for _ in range(count):
            cid, = struct.unpack_from("<H", b, o)
            n, = struct.unpack_from("<I", b, o + 4)
            o += 8
            ts = np.frombuffer(b, np.float32, n, o).astype(np.float64)
            o += n * 4
            vs = np.frombuffer(b, np.uint8, n * 6, o).reshape(n, 6)[:, :5].astype(np.float64) / 100.0
            o = (o + n * 6 + 3) & ~3
            m = (ts >= t0 - 1.0) & (ts <= t1 + 1.0)
            if m.any():
                raw_by_member.setdefault(cid, []).append((ts[m], vs[m]))

    openings: dict[int, np.ndarray] = {}
    vowels: dict[int, np.ndarray] = {}
    for cid, parts in raw_by_member.items():
        ts = np.concatenate([p[0] for p in parts])
        vs = np.concatenate([p[1] for p in parts], axis=0)
        order = np.argsort(ts)
        ts, vs = ts[order], vs[order]
        # Interpolate each vowel channel onto grid (hold 0 outside recorded span or across > 0.25s gaps)
        lo = np.clip(np.searchsorted(ts, grid, side="right") - 1, 0, len(ts) - 1)
        hi = np.minimum(lo + 1, len(ts) - 1)
        span = ts[hi] - ts[lo]
        valid = (grid >= ts[0]) & (grid <= ts[-1])
        k = np.where((span > 0) & (span < 0.25), np.clip((grid - ts[lo]) / np.where(span > 0, span, 1.0), 0.0, 1.0), 0.0)
        interp_v = vs[lo] * (1.0 - k[:, None]) + vs[hi] * k[:, None]
        interp_v[~valid] = 0.0
        vmax = interp_v.max(axis=1)
        # Normalize against member's active 90th percentile over the song (floored at LIP_NORM_FLOOR)
        active_vals = vmax[vmax > 0.02]
        p90 = float(np.percentile(active_vals, 90)) if len(active_vals) >= 15 else 0.0
        if p90 < LIP_NORM_FLOOR:
            # Member did not meaningfully sing in this song window
            continue
        openings[cid] = np.clip(vmax / max(p90, LIP_NORM_FLOOR), 0.0, 2.0)
        vowels[cid] = interp_v

    return grid, openings, vowels


def attribute_singers_for_span(
    grid: np.ndarray,
    openings: dict[int, np.ndarray],
    t_start: float,
    t_end: float,
    active_thresh: float = 0.22,
    rel_thresh: float = 0.56,
    edge_trim_s: float = 0.08,
) -> list[int]:
    """Identify which member(s) sing in [t_start, t_end] from normalized lip openings.

    Trims a small margin (`edge_trim_s`) off long-enough spans so lingering mouth-close decay from
    the preceding singer doesn't falsely turn a solo into a duet.
    Returns sorted list of character IDs, or [] for full-group unison.
    """
    if not openings or t_end <= t_start:
        return []
    m = _span_mask(grid, t_start, t_end, edge_trim_s)
    if not m.any():
        return []
    scores = {cid: float(arr[m].mean()) for cid, arr in openings.items()}
    peak = max(scores.values(), default=0.0)
    if peak < active_thresh:
        return []
    active = sorted(cid for cid, sc in scores.items() if sc >= active_thresh and sc >= peak * rel_thresh)
    return group_or(active, len(openings))


def _span_mask(grid: np.ndarray, t_start: float, t_end: float, edge_trim_s: float = 0.08) -> np.ndarray:
    a, b = t_start, t_end
    if b - a > edge_trim_s * 3.0:
        a += edge_trim_s
        b -= edge_trim_s
    m = (grid >= a) & (grid <= b)
    return m if m.any() else (grid >= t_start) & (grid <= t_end)


def group_or(active: list[int], total_singers: int) -> list[int]:
    # Full group rule: units/subgroups are 2-4 members; 5+ active (or >= N-1 of 4+) is full-group chorus ([])
    if total_singers >= 4 and (len(active) >= 5 or len(active) >= total_singers - 1):
        return []
    return active


# Singers from ZuraMaru's colour-coded lyric videos (youtube.com/@ZuraMaru_5; karaoke_zuramaru.py), which write a
# member's name over their portrait while they sing. A line takes the video's singers unless lip/ clearly disagrees:
# a named member's mouth stays shut (ZM_SHUT), or a member the video doesn't name opens theirs wide (ZM_CLEAR). In
# between, lip/ is ambiguous (a member mouthing a line someone else sings, two members' openings close together).
ZURAMARU_PATH = Path(__file__).with_name("karaoke_zuramaru.json")
ZM_SHUT = 0.12
ZM_CLEAR = 0.50


def zuramaru_perf_key(live: str, song_id: int, start: float) -> str:
    """A performance's key in karaoke_zuramaru.json: live/songId/start rounded to the second."""
    return f"{live}/{song_id}/{int(round(start))}"


def zuramaru_named_on_grid(members: dict[str, list[list[float]]], grid: np.ndarray, offset: float) -> dict[int, np.ndarray]:
    """cid -> whether the video names the member at each live time in `grid` (spans on the video's clock + offset)."""
    out = {}
    for c, spans in members.items():
        on = np.zeros(len(grid), dtype=bool)
        for a, b in spans:
            on |= (grid >= a + offset) & (grid < b + offset)
        out[int(c)] = on
    return out


@functools.cache
def _zuramaru_doc() -> dict[str, Any] | None:
    return json.loads(ZURAMARU_PATH.read_text(encoding="utf-8")) if ZURAMARU_PATH.exists() else None


def zuramaru_track(
    live: str, song_id: int, start: float, grid: np.ndarray, openings: dict[int, np.ndarray],
) -> tuple[dict[int, np.ndarray] | None, str]:
    """cid -> whether ZuraMaru's video names the member at each `grid` time, and the video's id; or None and why not.

    Only where the video's lineup is the performance's: a 104th video's parts were handed to other members when the
    105th sang the song (Natsumeki Pain), so its names would be the wrong people.
    """
    doc = _zuramaru_doc()
    if doc is None:
        return None, "no karaoke_zuramaru.json"
    perf = doc["performances"].get(zuramaru_perf_key(live, song_id, start))
    if not perf:
        return None, "no video for this performance"
    members = doc["videos"][perf["video"]]["members"]
    # who sings it: a member whose mouth opens a few times in the slice (the end of an MC, 0.2-1% of it) doesn't;
    # the song's singers open theirs 27-42% of it (2026-12-17)
    singers = {c for c, arr in openings.items() if (arr > 0.22).mean() >= 0.05}
    if singers != {int(c) for c in members}:
        return None, f"video {perf['video']}'s lineup isn't this performance's"
    return zuramaru_named_on_grid(members, grid, perf["offset"]), perf["video"]


def zuramaru_named(named: dict[int, np.ndarray], grid: np.ndarray, t_start: float, t_end: float) -> list[int] | None:
    """The members the video names for at least half of [t_start, t_end], or None where it names nobody."""
    m = _span_mask(grid, t_start, t_end)
    if not m.any():
        return None
    out = sorted(c for c, on in named.items() if on[m].mean() >= 0.5)
    return out or None


def attribute_singers(
    grid: np.ndarray,
    openings: dict[int, np.ndarray],
    zm: dict[int, np.ndarray] | None,
    t_start: float,
    t_end: float,
) -> list[int]:
    """Singers of [t_start, t_end]: ZuraMaru's video's where lip/ agrees or can't tell, else lip/'s."""
    lip = attribute_singers_for_span(grid, openings, t_start, t_end)
    named = zuramaru_named(zm, grid, t_start, t_end) if zm else None
    if named is None:
        return lip
    m = _span_mask(grid, t_start, t_end)
    scores = {c: float(arr[m].mean()) for c, arr in openings.items()}
    if any(scores.get(c, 0.0) < ZM_SHUT for c in named):
        return lip
    if any(s >= ZM_CLEAR for c, s in scores.items() if c not in named):
        return lip
    return group_or(named, len(openings))


_CLAUSE_END_TOKENS = {"て", "なら", "たら", "けど", "けれど", "から", "のに", "って", "ば", "よ", "ね", "さ", "わ"}
_NO_SPLIT_BEFORE = {"は", "が", "を", "に", "へ", "で", "と", "も", "の", "から", "まで", "より", "か", "ね", "よ", "さ", "わ", "て", "って", "じゃ", "じゃあ"}


def _is_clause_boundary(runs: list[dict[str, Any]], ri: int) -> bool:
    """True if splitting right AFTER runs[ri] lands on a natural musical/grammatical phrase boundary."""
    if ri < 0 or ri >= len(runs) - 1:
        return False
    cur = runs[ri]
    nxt = runs[ri + 1]
    nk = nxt.get("k", "")
    # Never start a new split line with a trailing particle/conjunction (e.g. 姫で | もなくて)
    if nk in _NO_SPLIT_BEFORE:
        return False
    post = cur.get("post") or ""
    # Explicit whitespace (Japanese space or punctuation) — avoid splitting mid-English phrase like "You | believe!"
    is_both_latin = cur.get("k", "").isascii() and nk.isascii()
    if any(ch in "、。,…‥!！?？「」『』\u3000" for ch in post):
        return True
    if not is_both_latin and " " in post:
        return True
    # Breath gap >= 0.14 s between adjacent runs
    cm = cur.get("m") or []
    nm = nxt.get("m") or []
    if cm and nm and (nm[0]["t"] - (cm[-1]["t"] + cm[-1]["d"])) >= 0.14:
        return True
    # Clause-ending particle/conjunction followed by a new clause
    if cur.get("k") in _CLAUSE_END_TOKENS:
        return True
    return False


def _distinct_singer_change(a: list[int], b: list[int]) -> bool:
    """True when singer sets a and b represent a genuine handoff rather than breath variance in a duet/unit."""
    if a == b:
        return False
    sa, sb = set(a), set(b)
    # Full-group ([] = all) <-> Solo or small unit
    if not sa or not sb:
        other = sa or sb
        return len(other) <= 3
    # Disjoint solo-to-solo or unit-to-unit handoff (e.g. Izumi -> Ceras, Edel Note -> Mira-Cra Park!)
    if sa.isdisjoint(sb):
        return True
    # Solo expanding cleanly into a unit of 3+ (e.g. Megumi solo -> Mira-Cra Park! trio)
    if (len(sa) == 1 and len(sb) >= 3) or (len(sb) == 1 and len(sa) >= 3):
        return True
    # Otherwise (e.g. [Izu, Cer] <-> [Cer] or [Tsu, Say, Kos] <-> [Say, Kos]) treat as shared duet/unit
    return False


def split_singer_handoff_lines(
    line: dict[str, Any],
    grid: np.ndarray,
    openings: dict[int, np.ndarray],
    zm: dict[int, np.ndarray] | None = None,
    min_clause_s: float = 0.85,
) -> list[dict[str, Any]]:
    """Split a karaoke line into separate clean lines at phrase boundaries when singers genuinely hand off.

    Following concert fansub / DAM / JOYSOUND conventions:
      - Never split mid-word (only at natural clause/space/punctuation/breath boundaries).
      - Never emit mixed white-without-dots + solo color fragments on one continuous line.
      - Breath dips inside a duet or unit keep one unified singer set for the whole line.
    """
    runs = line.get("runs") or []
    if len(runs) < 2 or not openings:
        return [line]

    # Partition runs into natural clauses
    clauses: list[list[dict[str, Any]]] = []
    cur_clause: list[dict[str, Any]] = []
    for ri, r in enumerate(runs):
        cur_clause.append(r)
        if _is_clause_boundary(runs, ri):
            clauses.append(cur_clause)
            cur_clause = []
    if cur_clause:
        clauses.append(cur_clause)

    if len(clauses) < 2:
        return [line]

    def clause_span(cl: list[dict[str, Any]]) -> tuple[float, float]:
        ms = [m for r in cl for m in (r.get("m") or [])]
        return (ms[0]["t"], ms[-1]["t"] + ms[-1]["d"]) if ms else (0.0, 0.0)

    # Merge overly short clauses (< min_clause_s) with their neighbor before attributing singers
    merged: list[list[dict[str, Any]]] = []
    for cl in clauses:
        t0, t1 = clause_span(cl)
        if merged and (t1 - t0) < min_clause_s:
            merged[-1].extend(cl)
        else:
            merged.append(list(cl))
    if len(merged) >= 2:
        t0, t1 = clause_span(merged[0])
        if (t1 - t0) < min_clause_s:
            merged[1] = merged[0] + merged[1]
            merged.pop(0)
    if len(merged) < 2:
        return [line]

    # Attribute singers per clause, then merge adjacent clauses unless there is a genuine handoff
    groups: list[tuple[list[int], list[dict[str, Any]]]] = []
    for cl in merged:
        t0, t1 = clause_span(cl)
        if t1 <= t0:
            continue
        c = attribute_singers(grid, openings, zm, t0, t1)
        if groups and not _distinct_singer_change(groups[-1][0], c):
            # Re-evaluate combined span so the shared duet/unit attribution uses full evidence
            comb_runs = groups[-1][1] + cl
            ct0, ct1 = clause_span(comb_runs)
            comb_c = attribute_singers(grid, openings, zm, ct0, ct1)
            groups[-1] = (comb_c, comb_runs)
        else:
            groups.append((c, cl))

    if len(groups) < 2:
        return [line]

    out: list[dict[str, Any]] = []
    for gi, (c, cl_runs) in enumerate(groups):
        clean_runs = [dict(r) for r in cl_runs]
        # Trim leading/trailing whitespace on split clause edges so lines center cleanly
        first_r = clean_runs[0]
        if first_r.get("pre"):
            trimmed_pre = first_r["pre"].lstrip(" \u3000")
            if trimmed_pre:
                first_r["pre"] = trimmed_pre
            else:
                first_r.pop("pre", None)
        last_r = clean_runs[-1]
        if last_r.get("post"):
            trimmed = last_r["post"].rstrip(" \u3000")
            if trimmed:
                last_r["post"] = trimmed
            else:
                last_r.pop("post", None)
        last_r.pop("rSpace", None)
        t0, t1 = clause_span(clean_runs)
        out.append({
            "s": round(t0 - LEAD_IN_S, 2),
            "e": round(t1 + LEAD_OUT_S, 2),
            "c": c,
            "runs": clean_runs,
        })
    return out


# ---------------------------------------------------------------------------
# Sample-accurate audio slicing + Demucs vocal separation
# ---------------------------------------------------------------------------

def slice_audio_wav(audio_m4a: Path, out_wav: Path, start_s: float, dur_s: float, sr: int = 44100, channels: int = 2) -> None:
    """Sample-accurately slice audio.m4a using ffmpeg output seeking (-i before -ss)."""
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-y", "-v", "error",
        "-i", str(audio_m4a),
        "-ss", f"{start_s:.4f}",
        "-t", f"{dur_s:.4f}",
        "-ac", str(channels),
        "-ar", str(sr),
        "-c:a", "pcm_s16le",
        str(out_wav),
    ]
    subprocess.run(cmd, check=True)


def resample_mono_16k(in_wav: Path, out_wav: Path) -> None:
    cmd = [
        "ffmpeg", "-y", "-v", "error",
        "-i", str(in_wav),
        "-ac", "1",
        "-ar", str(SAMPLE_RATE),
        "-c:a", "pcm_s16le",
        str(out_wav),
    ]
    subprocess.run(cmd, check=True)


def separate_vocals_demucs(slice_wav: Path, out_dir: Path, model_name: str = "htdemucs_ft") -> Path:
    """Run Demucs two-stem vocal separation and return path to vocals.wav."""
    expected = out_dir / model_name / slice_wav.stem / "vocals.wav"
    if expected.exists():
        return expected
    out_dir.mkdir(parents=True, exist_ok=True)
    cmd = [
        sys.executable, "-m", "demucs",
        "-n", model_name,
        "--two-stems=vocals",
        "-o", str(out_dir),
        str(slice_wav),
    ]
    print(f"  [demucs] separating vocals ({model_name})...")
    subprocess.run(cmd, check=True)
    if not expected.exists():
        raise FileNotFoundError(f"Demucs did not produce {expected}")
    return expected


def load_wav_float32(path: Path) -> tuple[np.ndarray, int]:
    with wave.open(str(path), "rb") as wf:
        sr = wf.getframerate()
        ch = wf.getnchannels()
        n = wf.getnframes()
        raw = wf.readframes(n)
    pcm = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    if ch > 1:
        pcm = pcm.reshape(-1, ch).mean(axis=1)
    return pcm, sr


# ---------------------------------------------------------------------------
# CTC Forced Alignment (NextFire/mms-300m-ForcedAligner-karaoke-ja-Latn)
# ---------------------------------------------------------------------------

def _clean_romaji_for_ctc(r: str, vocab: dict[str, int]) -> str:
    """Normalize a mora's romaji to characters present in the MMS CTC vocabulary."""
    s = r.lower()
    # Map common unicode/macrons
    s = s.replace("ā", "aa").replace("ī", "ii").replace("ū", "uu").replace("ē", "ee").replace("ō", "oo")
    s = re.sub(r"[^a-z']", "", s)
    return "".join(ch for ch in s if ch in vocab)


def compute_ctc_emissions(
    waveform: np.ndarray,
    model_id: str = DEFAULT_MODEL_ID,
    chunk_s: float = 30.0,
    overlap_s: float = 4.0,
) -> tuple[np.ndarray, float, dict[str, int], int]:
    """Run chunked Wav2Vec2/MMS CTC inference and return (log_probs [T, V], frame_dur_s, vocab, blank_id)."""
    import torch
    from transformers import AutoModelForCTC, AutoTokenizer, Wav2Vec2FeatureExtractor

    device = "mps" if torch.backends.mps.is_available() else ("cuda" if torch.cuda.is_available() else "cpu")
    print(f"  [ctc] loading {model_id} on {device}...")
    tokenizer = AutoTokenizer.from_pretrained(model_id)
    feat_ext = Wav2Vec2FeatureExtractor.from_pretrained(model_id)
    model = AutoModelForCTC.from_pretrained(model_id).to(device)
    model.eval()

    vocab = tokenizer.get_vocab()
    blank_id = tokenizer.pad_token_id if tokenizer.pad_token_id is not None else 0

    chunk_samples = int(chunk_s * SAMPLE_RATE)
    overlap_samples = int(overlap_s * SAMPLE_RATE)
    step_samples = chunk_samples - 2 * overlap_samples
    total_samples = len(waveform)

    pieces: list[np.ndarray] = []
    start = 0
    with torch.no_grad():
        while start < total_samples:
            end = min(total_samples, start + chunk_samples)
            seg = waveform[start:end]
            if len(seg) < 400:
                break
            inputs = feat_ext(seg, sampling_rate=SAMPLE_RATE, return_tensors="pt")
            logits = model(inputs.input_values.to(device)).logits[0]
            log_probs = torch.log_softmax(logits, dim=-1).cpu().numpy()

            # Trim half the overlap on interior boundaries for seamless stitching
            frames_per_sec = log_probs.shape[0] / (len(seg) / SAMPLE_RATE)
            trim_l = int(round(overlap_s * frames_per_sec)) if start > 0 else 0
            trim_r = int(round(overlap_s * frames_per_sec)) if end < total_samples else 0
            hi = log_probs.shape[0] - trim_r if trim_r > 0 else log_probs.shape[0]
            pieces.append(log_probs[trim_l:hi])

            if end >= total_samples:
                break
            start += step_samples

    full_lp = np.concatenate(pieces, axis=0)
    frame_dur = (total_samples / SAMPLE_RATE) / max(1, full_lp.shape[0])
    return full_lp, frame_dur, vocab, blank_id


def apply_lip_silence_prior(
    log_probs: np.ndarray,
    frame_dur: float,
    slice_start_s: float,
    lip_grid: np.ndarray,
    openings: dict[int, np.ndarray],
    blank_id: int,
    silence_min_s: float = 1.2,
    blank_boost: float = 3.5,
) -> np.ndarray:
    """Encourage CTC alignment to stay on <blank> during sustained stretches where all mouths are closed."""
    if not openings:
        return log_probs
    summed = np.zeros_like(lip_grid)
    for arr in openings.values():
        summed = np.maximum(summed, arr)

    # Identify sustained silent runs (> silence_min_s with max opening < 0.08)
    silent = summed < 0.08
    min_frames = int(round(silence_min_s / LIP_STEP))
    # Morphological open: keep only silent runs >= min_frames, shrunk by 0.25s margin on each side
    margin = int(round(0.25 / LIP_STEP))
    gated = np.zeros_like(silent)
    i = 0
    n = len(silent)
    while i < n:
        if silent[i]:
            j = i
            while j < n and silent[j]:
                j += 1
            if j - i >= min_frames:
                a = min(j, i + margin)
                b = max(a, j - margin)
                gated[a:b] = True
            i = j
        else:
            i += 1

    # Map onto CTC frame timestamps
    T = log_probs.shape[0]
    ctc_t = slice_start_s + (np.arange(T) + 0.5) * frame_dur
    idx = np.clip(np.searchsorted(lip_grid, ctc_t) - 1, 0, len(gated) - 1)
    is_sil = gated[idx]
    out = log_probs.copy()
    out[is_sil, blank_id] += blank_boost
    return out


def frame_vocal_db(waveform: np.ndarray, n_frames: int, frame_dur: float) -> np.ndarray:
    """Vocal-stem level per CTC frame in dB below the song's 95th percentile."""
    sq = np.concatenate([[0.0], np.cumsum(waveform.astype(np.float64) ** 2)])
    edges = np.minimum(len(waveform), np.round(np.arange(n_frames + 1) * frame_dur * SAMPLE_RATE).astype(np.int64))
    n = np.maximum(1, edges[1:] - edges[:-1])
    db = 10 * np.log10((sq[edges[1:]] - sq[edges[:-1]]) / n + 1e-12)
    return db - np.percentile(db, 95)


def vocal_silences(vocal_db: np.ndarray, frame_dur: float, min_s: float) -> np.ndarray:
    """Frames inside a run of at least `min_s` where the vocal stem is under VOCAL_SILENCE_DB."""
    silent = vocal_db < VOCAL_SILENCE_DB
    min_frames = max(1, int(round(min_s / frame_dur)))
    out = np.zeros_like(silent)
    i, n = 0, len(silent)
    while i < n:
        if not silent[i]:
            i += 1
            continue
        j = i
        while j < n and silent[j]:
            j += 1
        if j - i >= min_frames:
            out[i:j] = True
        i = j
    return out


def apply_vocal_silence_prior(
    log_probs: np.ndarray, vocal_db: np.ndarray, frame_dur: float, blank_id: int
) -> np.ndarray:
    """Keep morae off stretches where the separated vocals are silent (VOCAL_SILENCE_DB, VOCAL_SILENCE_MIN_S or more).

    The lip prior alone left morae there: a line's tail after its singer stopped (Ladybug's の, I Do Me!'s わかったから
    3 s into a dance break), held at MAX_MORA_DUR_S, 2026-12-16."""
    gated = vocal_silences(vocal_db, frame_dur, VOCAL_SILENCE_MIN_S)
    out = log_probs.copy()
    out[gated, blank_id] += VOCAL_SILENCE_BOOST
    return out


def viterbi_ctc_align(
    log_probs: np.ndarray,
    token_ids: list[int],
    blank_id: int,
    windows: list[tuple[int, int] | None] | None = None,
) -> list[tuple[int, int]]:
    """Vectorized Viterbi CTC forced alignment returning (start_frame, end_frame) per token in token_ids.

    Uses standard extended state sequence [blank, tok0, blank, tok1, ..., blank] so each token
    spans its contiguous emitting frames cleanly. Runs in ~0.2 s for a 5-minute song.
    `windows` (one per token, or None) keeps a token inside [first_frame, end_frame).
    """
    T = log_probs.shape[0]
    L = len(token_ids)
    if L == 0:
        return []
    S = 2 * L + 1
    if T < L:
        raise ValueError(f"Audio too short ({T} frames) for {L} tokens")

    # State token lookup: even indices = blank, odd indices = token_ids[s // 2]
    state_tok = np.full(S, blank_id, dtype=np.int64)
    state_tok[1::2] = np.asarray(token_ids, dtype=np.int64)
    # Whether skipping from s-2 -> s is allowed (always allowed into blank or when token != prev token)
    can_skip = np.zeros(S, dtype=bool)
    for s in range(2, S):
        if s % 2 == 1 and state_tok[s] != state_tok[s - 2]:
            can_skip[s] = True

    NEG_INF = -1e30
    state_lo = np.zeros(S, dtype=np.int64)
    state_hi = np.full(S, T, dtype=np.int64)
    for i, w in enumerate(windows or []):
        if w is not None:
            state_lo[2 * i + 1], state_hi[2 * i + 1] = w

    def emissions(t: int) -> np.ndarray:
        e = log_probs[t, state_tok]
        return np.where((state_lo <= t) & (t < state_hi), e, NEG_INF) if windows else e

    dp = np.full(S, NEG_INF, dtype=np.float64)
    e0 = emissions(0)
    dp[0] = e0[0]
    dp[1] = e0[1]

    # Backpointer: 0 = stay (s), 1 = step (s-1), 2 = skip (s-2)
    back = np.zeros((T, S), dtype=np.uint8)

    for t in range(1, T):
        emit = emissions(t)
        prev = dp
        stay = prev
        step = np.empty(S, dtype=np.float64)
        step[0] = NEG_INF
        step[1:] = prev[:-1]

        skip = np.full(S, NEG_INF, dtype=np.float64)
        skip[2:] = np.where(can_skip[2:], prev[:-2], NEG_INF)

        # Pick best transition
        best = stay.copy()
        choice = np.zeros(S, dtype=np.uint8)

        m1 = step > best
        best[m1] = step[m1]
        choice[m1] = 1

        m2 = skip > best
        best[m2] = skip[m2]
        choice[m2] = 2

        dp = best + emit
        back[t] = choice

    # Backtrack from best of final blank or final token
    s = S - 1 if dp[S - 1] >= dp[S - 2] else S - 2
    path = np.empty(T, dtype=np.int64)
    for t in range(T - 1, -1, -1):
        path[t] = s
        c = back[t, s]
        if c == 1:
            s -= 1
        elif c == 2:
            s -= 2

    # Extract [start_frame, end_frame) for each odd state (token i = state 2*i + 1)
    spans: list[tuple[int, int]] = []
    for i in range(L):
        st = 2 * i + 1
        frames = np.where(path == st)[0]
        if len(frames) > 0:
            spans.append((int(frames[0]), int(frames[-1]) + 1))
        else:
            prev_end = spans[-1][1] if spans else 0
            spans.append((prev_end, min(T, prev_end + 1)))
    return spans


STRAY_GAP_S = 4.5
STRAY_MORA_S = 0.28
LOCAL_GAP_S = 0.5  # a scattered line is re-aligned up to a vocal silence this long
FINAL_DRIFT_S = 40.0


def pack_stray_morae(flat: list[tuple[int, int, float, float]]) -> list[tuple[int, int, float, float]]:
    """Split a line's (ri, mi, start, end) morae at gaps over STRAY_GAP_S, keep the cluster with the most morae,
    and move the others next to it (STRAY_MORA_S each, before it or after it, in order)."""
    if len(flat) < 2:
        return flat
    clusters: list[list[tuple[int, int, float, float]]] = [[flat[0]]]
    for m in flat[1:]:
        if m[2] - clusters[-1][-1][3] > STRAY_GAP_S:
            clusters.append([m])
        else:
            clusters[-1].append(m)
    if len(clusters) == 1:
        return flat
    keep = max(range(len(clusters)), key=lambda i: len(clusters[i]))
    before = [m for c in clusters[:keep] for m in c]
    after = [m for c in clusters[keep + 1:] for m in c]
    start = clusters[keep][0][2] - 0.02 - STRAY_MORA_S * len(before)
    out = [(ri, mi, start + i * STRAY_MORA_S, start + (i + 1) * STRAY_MORA_S) for i, (ri, mi, _, _) in enumerate(before)]
    out += clusters[keep]
    end = clusters[keep][-1][3] + 0.02
    out += [(ri, mi, end + i * STRAY_MORA_S, end + (i + 1) * STRAY_MORA_S) for i, (ri, mi, _, _) in enumerate(after)]
    return out


def align_song_lyrics(
    lyrics_doc: dict[str, Any],
    log_probs: np.ndarray,
    frame_dur: float,
    slice_start_s: float,
    vocab: dict[str, int],
    blank_id: int,
    lip_grid: np.ndarray,
    openings: dict[int, np.ndarray],
    vowels: dict[int, np.ndarray],
    vocal_stem: np.ndarray | None,
    windows: dict[int, tuple[float, float]] | None = None,
    zm: dict[int, np.ndarray] | None = None,
    spread: set[int] | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Align all lines/runs/morae of a song and return (karaoke_lines, qc_rows).

    `vocal_stem` is the 16 kHz separated vocals the emissions came from (None for the raw mix, which has no silences
    to go by); `windows` maps a line index to the (t0, t1) it's sung in; `zm` is ZuraMaru's video's names on the
    `lip_grid` (zuramaru_track), or None; `spread` lists windowed lines spread over the voice in their window.
    """
    T = log_probs.shape[0]
    vocal_db = frame_vocal_db(vocal_stem, T, frame_dur) if vocal_stem is not None else np.zeros(T)
    gated_lp = apply_lip_silence_prior(log_probs, frame_dur, slice_start_s, lip_grid, openings, blank_id)
    gated_lp = apply_vocal_silence_prior(gated_lp, vocal_db, frame_dur, blank_id)

    # Flatten every mora's romaji characters into a CTC token sequence with back-references
    token_ids: list[int] = []
    token_windows: list[tuple[int, int] | None] = []
    mora_char_ranges: list[tuple[int, int, int, int, int]] = []  # (li, ri, mi, tok_start, tok_end)

    def frame_window(w: tuple[float, float]) -> tuple[int, int]:
        return int((w[0] - slice_start_s) / frame_dur), int(math.ceil((w[1] - slice_start_s) / frame_dur))

    lines_in = lyrics_doc["lines"]
    windows = windows or {}
    line_ranges: dict[int, list[tuple[int, int, int, int, int]]] = {}
    for li, line in enumerate(lines_in):
        fw = frame_window(windows[li]) if li in windows else None
        for ri, run in enumerate(line.get("runs", [])):
            for mi, m in enumerate(run.get("m") or []):
                cleaned = _clean_romaji_for_ctc(m.get("r", ""), vocab)
                t0 = len(token_ids)
                for ch in cleaned:
                    token_ids.append(vocab[ch])
                    token_windows.append(fw)
                t1 = len(token_ids)
                mora_char_ranges.append((li, ri, mi, t0, t1))
                line_ranges.setdefault(li, []).append((li, ri, mi, t0, t1))
    for li, (f0, f1) in ((li, frame_window(w)) for li, w in windows.items()):
        rs = line_ranges.get(li, [])
        if not rs or f0 < 0 or f1 > T or f1 - f0 < 2 * (rs[-1][4] - rs[0][3]):
            # an impossible window would leave every path at NEG_INF and scramble the rest of the song
            raise ValueError(f"window {windows[li]} for line {li} doesn't fit its {rs[-1][4] - rs[0][3] if rs else 0} "
                             f"tokens inside the slice")

    spans = viterbi_ctc_align(gated_lp, token_ids, blank_id, token_windows if windows else None)

    # Map character spans back onto morae
    mora_times: dict[tuple[int, int, int], tuple[float, float]] = {}

    def map_spans(ranges: list[tuple[int, int, int, int, int]], spans: list[tuple[int, int]], f_off: int = 0) -> None:
        last_end = slice_start_s + (spans[0][0] + f_off) * frame_dur if spans else slice_start_s
        for li, ri, mi, t0, t1 in ranges:
            if t1 > t0:
                st = slice_start_s + (spans[t0][0] + f_off) * frame_dur
                en = slice_start_s + (spans[t1 - 1][1] + f_off) * frame_dur
                if en - st > MAX_MORA_DUR_S:
                    # Prevent final/held token from clinging into post-song applause or instrumental breaks
                    en = st + MAX_MORA_DUR_S
                if en - st < MIN_MORA_DUR_S:
                    en = st + MIN_MORA_DUR_S
                mora_times[(li, ri, mi)] = (st, en)
                last_end = en
            else:
                mora_times[(li, ri, mi)] = (last_end, last_end + MIN_MORA_DUR_S)
                last_end += MIN_MORA_DUR_S

    map_spans(mora_char_ranges, spans)

    # A line is never sung across more than STRAY_GAP_S of silence: morae the aligner left out there (in an
    # intro, a dance break, the applause after the song, the "la"s of an outro the wiki doesn't list; 14 lines of
    # 4,391 on 2026-12-16, up to 67 s away) are misplaced. Align the line again on its own, inside the stretch of
    # singing around its largest cluster (to the nearest VOCAL_SILENCE_DB silence, between its neighbours); a line
    # that doesn't fit there gets its strays packed against the cluster. (Not a line SONG_FIXES places.)
    in_gap = vocal_silences(vocal_db, frame_dur, LOCAL_GAP_S)

    def frame(t: float) -> int:
        return min(T, max(0, int(round((t - slice_start_s) / frame_dur))))

    def line_flat(li: int) -> list[tuple[int, int, float, float]]:
        return [(ri, mi, *mora_times[(li, ri, mi)]) for _, ri, mi, _, _ in line_ranges.get(li, [])]

    for li in range(len(lines_in)):
        if li in windows or li not in line_ranges:
            continue
        flat = line_flat(li)
        packed = pack_stray_morae(flat)
        if packed is flat:
            continue
        kept = [p for p, q in zip(packed, flat) if p == q]
        prev_end = max((m[3] for m in line_flat(li - 1)), default=slice_start_s)
        # the next line's own strays aren't fixed yet: bound by its largest cluster, not its first mora
        nxt = line_flat(li + 1)
        nxt_kept = [p for p, q in zip(pack_stray_morae(nxt), nxt) if p == q]
        next_start = nxt_kept[0][2] if nxt_kept else slice_start_s + T * frame_dur
        f_lo, f_hi = frame(kept[0][2]), frame(kept[-1][3])
        lo_bound, hi_bound = frame(prev_end), frame(next_start)
        while f_lo > lo_bound and not in_gap[f_lo - 1]:
            f_lo -= 1
        while f_hi < hi_bound and not in_gap[f_hi]:
            f_hi += 1
        ranges = line_ranges[li]
        toks = token_ids[ranges[0][3]:ranges[-1][4]]
        if toks and f_hi - f_lo >= 2 * len(toks):
            sub = viterbi_ctc_align(gated_lp[f_lo:f_hi], toks, blank_id)
            base = ranges[0][3]
            map_spans([(a, b, c, t0 - base, t1 - base) for a, b, c, t0, t1 in ranges], sub, f_lo)
        else:
            for ri, mi, st, en in packed:
                mora_times[(li, ri, mi)] = (st, en)

    # A line the aligner can't hear (SONG_FIXES "spread") is spread over the voice the vocal stem shows inside its
    # window (its longest voiced run, between the neighbouring lines), each mora's share by its CTC tokens: Natsumeki
    # Pain's quiet English "Let's enjoy summer time!" in fes-20250829, which the Japanese model crushed into 0.5 s of a
    # 1.4-1.5 s voice. Without a vocal stem (--no-demucs) there's no voice to go by, so the aligner's timing stays.
    for li in sorted(spread or ()) if vocal_stem is not None else ():
        rs = line_ranges.get(li)
        if not rs:
            continue
        f0, f1 = frame_window(windows[li])
        voiced = np.convolve((vocal_db[f0:f1] >= VOCAL_SILENCE_DB).astype(float), np.ones(5) / 5, mode="same") >= 0.6
        runs, start = [], None
        for k, v in enumerate(np.append(voiced, False)):
            if v and start is None:
                start = k
            elif not v and start is not None:
                runs.append((start, k))
                start = None
        prev_end = max((m[3] for m in line_flat(li - 1)), default=-math.inf)
        next_start = min((m[2] for m in line_flat(li + 1)), default=math.inf)
        a, b = (slice_start_s + (f0 + k) * frame_dur for k in max(runs, key=lambda r: r[1] - r[0], default=(0, 0)))
        a, b = max(a, prev_end), min(b, next_start)
        weights = np.array([max(1, t1 - t0) for *_, t0, t1 in rs], dtype=float)
        if b - a < MIN_MORA_DUR_S * 2 * len(rs):
            print(f"  [spread] line {li}: only {max(0.0, b - a):.2f} s of voice in its window; left as aligned")
            continue
        edges = a + (b - a) * np.concatenate([[0.0], np.cumsum(weights) / weights.sum()])
        for (_, ri, mi, _, _), st, en in zip(rs, edges[:-1], edges[1:]):
            mora_times[(li, ri, mi)] = (float(st), float(en))

    # The song's last line drifting into the applause or the MC after it: placed over FINAL_DRIFT_S after the line
    # before (KEY of Like!, 上昇気流 and three Dream Believers, 51–69 s, some past the song's end, 2026-12-16) it was
    # sung right after that line; pack it there. Breaks inside a song run up to 60 s (Link to the FUTURE, in both its lives),
    # but no song ends on a lone line after one.
    keys = sorted(mora_times, key=lambda k: k[0])
    last_li = len(lines_in) - 1
    last_keys = [k for k in keys if k[0] == last_li]
    prev_ends = [mora_times[k][1] for k in keys if k[0] == last_li - 1]
    if last_keys and prev_ends and mora_times[last_keys[0]][0] - max(prev_ends) > FINAL_DRIFT_S:
        start = max(prev_ends) + 0.3
        for i, k in enumerate(last_keys):
            mora_times[k] = (start + i * STRAY_MORA_S, start + (i + 1) * STRAY_MORA_S)

    # Assemble timed KaraokeLine objects + bridge micro-gaps inside lines
    out_lines: list[dict[str, Any]] = []
    for li, line in enumerate(lines_in):
        timed_runs: list[dict[str, Any]] = []
        line_first: float | None = None
        line_last: float | None = None

        # Gather all morae in this line so consecutive morae inside a word touch smoothly
        flat_morae: list[tuple[int, int, float, float]] = []
        for ri, run in enumerate(line.get("runs", [])):
            for mi in range(len(run.get("m") or [])):
                st, en = mora_times[(li, ri, mi)]
                flat_morae.append((ri, mi, st, en))

        # Stretch each mora smoothly up to the next mora if gap <= 0.18s (natural legato singing)
        smoothed: dict[tuple[int, int], tuple[float, float]] = {}
        for idx, (ri, mi, st, en) in enumerate(flat_morae):
            if idx + 1 < len(flat_morae):
                nxt_st = flat_morae[idx + 1][2]
                if 0 < nxt_st - en <= 0.18:
                    en = nxt_st
                elif nxt_st < en:
                    en = max(st + MIN_MORA_DUR_S, nxt_st)
            smoothed[(ri, mi)] = (st, en)

        for ri, run in enumerate(line.get("runs", [])):
            out_r: dict[str, Any] = {"k": run["k"]}
            if run.get("pre"):
                out_r["pre"] = run["pre"]
            post = run.get("post") or ""
            if post:
                out_r["post"] = post
            if run.get("rSpace"):
                out_r["rSpace"] = True

            ms_in = run.get("m") or []
            if ms_in:
                ms_out = []
                for mi, m in enumerate(ms_in):
                    st, en = smoothed[(ri, mi)]
                    dur = max(MIN_MORA_DUR_S, en - st)
                    entry: dict[str, Any] = {
                        "t": round(st, 2),
                        "d": round(dur, 2),
                        "r": m["r"],
                    }
                    if m.get("y") is not None:
                        entry["y"] = m["y"]
                    ms_out.append(entry)
                    line_first = st if line_first is None else min(line_first, st)
                    line_last = st + dur if line_last is None else max(line_last, st + dur)
                out_r["m"] = ms_out
            timed_runs.append(out_r)

        if line_first is None or line_last is None:
            continue

        singers = attribute_singers(lip_grid, openings, zm, line_first, line_last)
        k_line: dict[str, Any] = {
            "s": round(line_first - LEAD_IN_S, 2),
            "e": round(line_last + LEAD_OUT_S, 2),
            "c": singers,
            "runs": timed_runs,
        }
        out_lines.extend(split_singer_handoff_lines(k_line, lip_grid, openings, zm))

    # Fansub timing hygiene: clamp lead-in against prior line's sung end & link gaps < LINK_GAP_S
    for i in range(len(out_lines)):
        if i > 0:
            prev = out_lines[i - 1]
            cur = out_lines[i]
            prev_last_mora = max(m["t"] + m["d"] for r in prev["runs"] for m in (r.get("m") or []))
            cur_first_mora = min(m["t"] for r in cur["runs"] for m in (r.get("m") or []))
            gap = cur_first_mora - prev_last_mora
            if gap < LINK_GAP_S:
                # Link seamlessly without overlap flicker
                mid = round(max(prev_last_mora, cur_first_mora - min(0.15, max(0.0, gap * 0.5))), 2)
                prev["e"] = mid
                cur["s"] = mid
            else:
                cur["s"] = round(max(prev["e"], cur_first_mora - LEAD_IN_S), 2)

    # Compute QC metrics against lip/
    qc_rows: list[dict[str, Any]] = []
    summed_lip = np.zeros_like(lip_grid)
    for arr in openings.values():
        summed_lip = np.maximum(summed_lip, arr)

    for i, kl in enumerate(out_lines):
        ms = [m for r in kl["runs"] for m in (r.get("m") or [])]
        t0, t1 = ms[0]["t"], ms[-1]["t"] + ms[-1]["d"]
        m_win = (lip_grid >= t0) & (lip_grid <= t1)
        lip_mean = float(summed_lip[m_win].mean()) if m_win.any() else 0.0
        max_mora = max(m["d"] for m in ms)
        min_mora = min(m["d"] for m in ms)
        flags: list[str] = []
        if openings and lip_mean < 0.12:
            flags.append("low-lip")
        named = zuramaru_named(zm, lip_grid, t0, t1) if zm else None
        if named is not None and group_or(named, len(openings)) != kl["c"]:
            flags.append("lip/ over video (" + "+".join(MEMBER_NAMES[c][0] for c in named) + ")")
        if max_mora > 2.2:
            flags.append(f"long-mora({max_mora:.2f}s)")
        if (t1 - t0) > 12.0:
            flags.append(f"long-line({t1 - t0:.1f}s)")
        silent = 0
        for m in ms:
            f0 = max(0, int((m["t"] - slice_start_s) / frame_dur))
            f1 = min(len(vocal_db), max(f0 + 1, int((m["t"] + m["d"] - slice_start_s) / frame_dur)))
            silent += f1 > f0 and float(np.median(vocal_db[f0:f1])) < VOCAL_SILENCE_DB
        if silent:
            flags.append(f"silent({silent} morae)")
        text = "".join(f"{r.get('pre', '')}{r['k']}{r.get('post', '')}" for r in kl["runs"])
        qc_rows.append({
            "index": i,
            "s": t0,
            "e": t1,
            "singers": kl["c"],
            "lipMean": round(lip_mean, 2),
            "flags": flags,
            "text": text,
        })

    return out_lines, qc_rows


# ---------------------------------------------------------------------------
# QC HTML Report
# ---------------------------------------------------------------------------

def write_qc_report(live_id: str, audio_m4a: Path, song_reports: list[dict[str, Any]], out_html: Path) -> None:
    out_html.parent.mkdir(parents=True, exist_ok=True)
    sections = []
    for sr in song_reports:
        rows_html = []
        for row in sr["qc"]:
            cls = "flagged" if row["flags"] else ""
            dots = "".join(
                f'<span class="dot" style="background:{MEMBER_NAMES.get(c, ("?", "#fff"))[1]}" '
                f'title="{MEMBER_NAMES.get(c, (str(c), ""))[0]}"></span>'
                for c in row["singers"]
            ) or '<span class="all">ALL</span>'
            flag_txt = ", ".join(row["flags"])
            rows_html.append(
                f'<tr class="{cls}">'
                f'<td><button onclick="jump({row["s"]:.2f})">{row["s"]:.2f}–{row["e"]:.2f}s</button></td>'
                f'<td>{dots}</td>'
                f'<td>{html.escape(row["text"])}</td>'
                f'<td>{row["lipMean"]:.2f}</td>'
                f'<td class="flags">{html.escape(flag_txt)}</td>'
                f"</tr>"
            )
        flagged_n = sum(1 for r in sr["qc"] if r["flags"])
        sections.append(
            f'<h2>{html.escape(sr["titleEn"])} ({html.escape(sr["titleJa"])}) '
            f'<small>{len(sr["qc"])} lines · {flagged_n} flagged</small></h2>'
            f'<table><thead><tr><th>Time</th><th>Singers</th><th>Line</th><th>Lip</th><th>Flags</th></tr></thead>'
            f'<tbody>{"".join(rows_html)}</tbody></table>'
        )

    doc = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Karaoke QC — {html.escape(live_id)}</title>
<style>
body {{ font-family: system-ui, sans-serif; background: #0b0e14; color: #e2e8f0; margin: 24px; }}
audio {{ position: sticky; top: 8px; width: 100%; max-width: 720px; z-index: 10; }}
table {{ border-collapse: collapse; width: 100%; margin: 12px 0 32px; font-size: 13px; }}
th, td {{ border-bottom: 1px solid #1e293b; padding: 6px 8px; text-align: left; }}
tr.flagged {{ background: rgba(245, 158, 11, 0.14); }}
button {{ background: #1e293b; color: #fbbf24; border: 0; border-radius: 4px; padding: 2px 6px; cursor: pointer; }}
.dot {{ display: inline-block; width: 10px; height: 10px; border-radius: 99px; margin-right: 3px; }}
.all {{ font-size: 11px; color: #94a3b8; }}
.flags {{ color: #fbbf24; font-family: monospace; }}
</style></head><body>
<h1>Karaoke Alignment QC — {html.escape(live_id)}</h1>
<audio id="a" controls src="{audio_m4a.as_uri()}"></audio>
<script>function jump(t){{const a=document.getElementById('a');a.currentTime=Math.max(0,t-0.5);a.play();}}</script>
{"".join(sections)}
</body></html>"""
    out_html.write_text(doc, encoding="utf-8")


# ---------------------------------------------------------------------------
# Main CLI
# ---------------------------------------------------------------------------

def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("live", help="Live folder id (e.g. fes-20260330)")
    ap.add_argument("--songs", type=int, nargs="*", help="Filter to specific songIds (merges into existing karaoke.json)")
    ap.add_argument("--lyrics-dir", type=Path, default=LYRICS_DIR)
    ap.add_argument("--store", type=Path, default=None, help="Live asset store (default: public/assets/live)")
    ap.add_argument("--model", default=DEFAULT_MODEL_ID, help=f"CTC aligner model id (default: {DEFAULT_MODEL_ID})")
    ap.add_argument("--demucs-model", default="htdemucs_ft", help="Demucs model (htdemucs_ft or htdemucs)")
    ap.add_argument("--no-demucs", action="store_true", help="Skip vocal separation (use raw sliced mix)")
    ap.add_argument("--no-index", action="store_true", help="Do not add `karaoke` key to index.json")
    args = ap.parse_args()
    sys.path.insert(0, str(Path(__file__).resolve().parent))  # (python -I leaves the script's folder off the path)
    from karaoke_lyrics import line_to_runs  # SONG_FIXES' inserted lines

    store = args.store or default_store()
    live_dir = store / args.live
    ix_path = live_dir / "index.json"
    audio_m4a = live_dir / "audio.m4a"
    if not ix_path.exists() or not audio_m4a.exists():
        sys.exit(f"Missing {ix_path} or {audio_m4a}")

    ix = json.loads(ix_path.read_text(encoding="utf-8"))
    duration = float(ix["duration"])
    chunk_seconds = float(ix.get("chunkSeconds", 60.0))
    timelines = ix.get("timelines", [])

    # Load existing karaoke.json so partial --songs runs preserve previously aligned songs
    out_path = live_dir / "karaoke.json"
    existing_songs: dict[tuple[int | None, int], dict[str, Any]] = {}
    if out_path.exists():
        prev = json.loads(out_path.read_text(encoding="utf-8"))
        for s in prev.get("songs", []):
            existing_songs[(s.get("songId"), int(round(float(s["start"]))))] = s

    song_reports: list[dict[str, Any]] = []
    for idx, tl in enumerate(timelines):
        if tl.get("kind") != "song":
            continue
        sid = tl.get("songId")
        if sid is None:
            continue
        if args.songs and int(sid) not in args.songs:
            continue

        lyrics_path = args.lyrics_dir / f"{sid}.json"
        if not lyrics_path.exists():
            print(f"[skip] songId={sid} ({tl.get('titleEn')}): missing {lyrics_path} (run karaoke_lyrics.py first)")
            continue

        song_start = float(tl["start"])
        # End at next timeline start (or +360s capped at live duration)
        next_start = float(timelines[idx + 1]["start"]) if idx + 1 < len(timelines) else duration
        song_end = min(duration, next_start)
        if song_end - song_start < 30.0:
            song_end = min(duration, song_start + 300.0)

        slice_start = max(0.0, song_start - 3.0)
        slice_end = min(duration, song_end + 3.0)
        stem = f"{sid}_{int(round(song_start))}"
        work = WORK_DIR / args.live / stem
        work.mkdir(parents=True, exist_ok=True)
        print(f"\n=== {tl.get('titleEn')} (songId={sid}, {song_start:.1f}–{song_end:.1f}s) ===")

        slice_wav = work / "slice.wav"
        if not slice_wav.exists():
            print(f"  [slice] {slice_start:.2f}s + {slice_end - slice_start:.2f}s -> {slice_wav.name}")
            slice_audio_wav(audio_m4a, slice_wav, slice_start, slice_end - slice_start)

        if args.no_demucs:
            vocal_src = slice_wav
        else:
            vocal_src = separate_vocals_demucs(slice_wav, work / "demucs", args.demucs_model)

        # named by its source, so switching --no-demucs or --demucs-model doesn't reuse another source's resample
        vocals_16k = work / f"vocals_16k_{'mix' if args.no_demucs else args.demucs_model}.wav"
        if not vocals_16k.exists():
            resample_mono_16k(vocal_src, vocals_16k)

        waveform, _ = load_wav_float32(vocals_16k)
        lip_grid, openings, vowels = read_lip_window(live_dir, chunk_seconds, slice_start, slice_end)
        print(f"  [lip]   {len(openings)} active singers detected in window")

        log_probs, frame_dur, vocab, blank_id = compute_ctc_emissions(waveform, args.model)
        lyrics_doc = json.loads(lyrics_path.read_text(encoding="utf-8"))
        fix = SONG_FIXES.get((args.live, int(sid), int(round(song_start))), {})
        keep = list(fix.get("lines", range(len(lyrics_doc["lines"]))))
        stray = (set(fix.get("windows", {})) | set(fix.get("insert", {})) | set(fix.get("spread", ()))) - set(keep)
        if stray:
            raise ValueError(f"SONG_FIXES for {args.live} {sid}: windows, inserts or spreads on lines it drops: "
                             f"{sorted(stray)}")
        if set(fix.get("spread", ())) - set(fix.get("windows", {})):
            raise ValueError(f"SONG_FIXES for {args.live} {sid}: a spread line needs a window: "
                             f"{sorted(set(fix['spread']) - set(fix.get('windows', {})))}")
        lines_in: list[dict[str, Any]] = []
        windows: dict[int, tuple[float, float]] = {}
        spread: set[int] = set()
        for li in keep:
            if li in fix.get("windows", {}):
                windows[len(lines_in)] = fix["windows"][li]
            if li in fix.get("spread", ()):
                spread.add(len(lines_in))
            lines_in.append(lyrics_doc["lines"][li])
            for ja, romaji, w in fix.get("insert", {}).get(li, []):
                windows[len(lines_in)] = w
                lines_in.append({"ja": ja, "runs": line_to_runs(ja, ref_romaji=romaji), "refRomaji": romaji})
        lyrics_doc = {**lyrics_doc, "lines": lines_in}
        zm, zm_note = zuramaru_track(args.live, int(sid), song_start, lip_grid, openings)
        print(f"  [zm]    {f'singers from ZuraMaru video {zm_note}' if zm else f'lip/ only: {zm_note}'}")
        lines, qc = align_song_lyrics(
            lyrics_doc, log_probs, frame_dur, slice_start, vocab, blank_id, lip_grid, openings, vowels,
            None if args.no_demucs else waveform, windows, zm, spread,
        )

        song_entry = {
            "songId": int(sid),
            "titleJa": tl.get("titleJa") or lyrics_doc.get("titleJa") or "",
            "titleEn": tl.get("titleEn") or lyrics_doc.get("titleEn") or "",
            "start": round(song_start, 2),
            "end": round(song_end, 2),
            "lines": lines,
        }
        if zm:
            song_entry["singersVideo"] = zm_note  # the ZuraMaru video it took singers from
        existing_songs[(int(sid), int(round(song_start)))] = song_entry
        flagged = sum(1 for r in qc if r["flags"])
        print(f"  [done]  {len(lines)} lines aligned ({flagged} flagged in QC)")
        song_reports.append({"titleEn": song_entry["titleEn"], "titleJa": song_entry["titleJa"], "qc": qc})

    all_songs = sorted(existing_songs.values(), key=lambda s: s["start"])
    karaoke_doc = {
        "version": 1,
        "source": {
            "aligner": args.model,
            "singers": "lip/" if not any(s.get("singersVideo") for s in all_songs) else
                       "lip/, and ZuraMaru's colour-coded lyric videos (youtube.com/@ZuraMaru_5) for the songs with a "
                       "singersVideo",
            "verified": False,
        },
        "songs": all_songs,
    }
    # viewers' reviewed fixes (scripts/karaoke_fixes.json) on top of the alignment, so a re-run doesn't undo them
    from karaoke_fixes import apply_fixes, load_log
    for res in apply_fixes(karaoke_doc, load_log().get(args.live, [])):
        print(f"  [fix]   {res['note']}")
    out_path.write_text(json.dumps(karaoke_doc, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"\nWrote {out_path} ({len(all_songs)} song(s), {out_path.stat().st_size / 1024:.1f} KB)")

    if not args.no_index and ix.get("karaoke") != "karaoke.json":
        ix["karaoke"] = "karaoke.json"
        ix_path.write_text(json.dumps(ix, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"Updated {ix_path} with karaoke: karaoke.json")

    if song_reports:
        rep_path = WORK_DIR / args.live / "report.html"
        write_qc_report(args.live, audio_m4a, song_reports, rep_path)
        print(f"QC report: {rep_path}")


if __name__ == "__main__":
    main()
