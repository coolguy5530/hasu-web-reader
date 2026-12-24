#!/usr/bin/env python3
"""Forced-align all card voice lines (4,216 cues across 538 cards) into timed JA+EN subtitle phrases.

Reuses the Fes×LIVE karaoke forced aligner (`NextFire/mms-300m-ForcedAligner-karaoke-ja-Latn` +
vectorized Viterbi CTC alignment from `scripts/karaoke_align.py`), without Demucs since card voices
are clean, dry speech with no baked-in BGM.

Outputs:
  - Per-card checkpoint cache: `.inspect-tmp/card-voices-cache/voice_subs/<series>.json`
  - Merged cache committed to repo: `data_cache/card_voice_subs.json`

`--ja-only` aligns the Japanese alone (`voice_subs_ja/`, `data_cache/card_voice_subs_ja.json`): every Japanese phrase
keeps its own timing (pairing with English merges phrases to match its sentences), and rows carry no English:
`[start, end, ja]` or `[start, end, ja, speaker_cid]`. It's what the site's own build uses while the English is held
for LLLL Voices' permission (beta only).

Format per cue in `card_voice_subs.json`:
  - Single-phrase cue: `[[start, end]]` (uses full `voiceText[cue]` / `voiceEn[cue]`; optional 3rd
    element `speaker_cid` only when a multi-speaker card has a single named speaker)
  - Multi-phrase cue:  `[[start, end, ja, en], ...]` or `[[start, end, ja, en, speaker_cid], ...]`
    where `start`/`end` are seconds rounded to 2 decimal places.

Usage:
  uv run --group karaoke scripts/align_card_voices.py --cards 1022527 1020501 1011501
  uv run --group karaoke scripts/align_card_voices.py               # align all 538 voiced cards
  uv run --group karaoke scripts/align_card_voices.py --ja-only     # Japanese alone
"""
from __future__ import annotations

import argparse
import json
import math
import re
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

from build_live_index import DATA
from karaoke_align import (
    DEFAULT_MODEL_ID,
    SAMPLE_RATE,
    _clean_romaji_for_ctc,
    apply_vocal_silence_prior,
    frame_vocal_db,
    viterbi_ctc_align,
)
from karaoke_lyrics import kata_to_hira, mora_to_romaji, split_kana_morae

CARDS_DIR = ROOT / "public" / "data" / "cards"
VOICES_JA = ROOT / "data_cache" / "card_voices_ja.json"
VOICES_EN = ROOT / "data_cache" / "card_voices_en.json"
OUT_PATH = ROOT / "data_cache" / "card_voice_subs.json"
CACHE_DIR = DATA / ".inspect-tmp" / "card-voices-cache" / "voice_subs"
STORE_GACHA = DATA / "public" / "assets" / "gacha"

# Subtitle timing hygiene (seconds)
LEAD_IN_S = 0.08
LEAD_OUT_S = 0.22
MIN_CUE_S = 0.45
MAX_JA_PHRASE = 42

# Speaker tag detection for multi-speaker cards (e.g. "(沙知) ...", "(花帆) ...", "(梢・綴理) ...")
SPEAKER_TAG_RE = re.compile(r"^\s*[（(]([^)）]{1,16})[)）]\s*")
EN_SPEAKER_TAG_RE = re.compile(r"^\s*([A-Za-z][A-Za-z\s&・/]{1,24}?)\s*:\s*")

NAME_TO_CID: dict[str, int] = {
    "沙知": 1011, "sachi": 1011,
    "梢": 1021, "kozue": 1021, "kozu": 1021,
    "綴理": 1022, "tsuzuri": 1022, "tsuzu": 1022,
    "慈": 1023, "megumi": 1023, "megu": 1023,
    "花帆": 1031, "kaho": 1031,
    "さやか": 1032, "sayaka": 1032, "saya": 1032,
    "瑠璃乃": 1033, "rurino": 1033, "ruri": 1033,
    "吟子": 1041, "ginko": 1041,
    "小鈴": 1042, "kosuzu": 1042, "suzu": 1042,
    "姫芽": 1043, "hime": 1043,
    "泉": 1051, "izumi": 1051,
    "セラス": 1052, "ceras": 1052,
}

# Domain phonetic overrides before morphological analysis (Hasunosora names & terms)
PHONETIC_OVERRIDES: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"Fes×ReC[：:]LIVE", re.I), "フェスレクライブ"),
    (re.compile(r"Fes×LIVE", re.I), "フェスライブ"),
    (re.compile(r"With×MEETS", re.I), "ウィズミーツ"),
    (re.compile(r"Link!\s*Like!", re.I), "リンクライク"),
    (re.compile(r"DOLLCHESTRA", re.I), "ドルケストラ"),
    (re.compile(r"Cerise\s*Bouquet", re.I), "スリーズブーケ"),
    (re.compile(r"Mira-?Cra\s*Park!?", re.I), "みらくらぱーく"),
    (re.compile(r"Edel\s*Note", re.I), "エーデルノート"),
    (re.compile(r"Dream\s*Believers", re.I), "ドリームビリーバーズ"),
    (re.compile(r"Bloom\s*Garden\s*Party", re.I), "ブルームガーデンパーティー"),
    (re.compile(r"B\.G\.P\.?", re.I), "ビージーピー"),
    (re.compile(r"蓮ノ空"), "ハスノソラ"),
    (re.compile(r"綴理"), "ツヅリ"),
    (re.compile(r"梢"), "コズエ"),
    (re.compile(r"慈"), "メグミ"),
    (re.compile(r"花帆"), "カホ"),
    (re.compile(r"瑠璃乃"), "ルリノ"),
    (re.compile(r"吟子"), "ギンコ"),
    (re.compile(r"小鈴"), "コスズ"),
    (re.compile(r"姫芽"), "ヒメ"),
    (re.compile(r"沙知"), "サチ"),
    (re.compile(r"102期"), "ヒャクニキ"),
    (re.compile(r"103期"), "ヒャクサンキ"),
    (re.compile(r"104期"), "ヒャクヨンキ"),
    (re.compile(r"105期"), "ヒャクゴキ"),
    (re.compile(r"1年生"), "イチネンセイ"),
    (re.compile(r"2年生"), "ニネンセイ"),
    (re.compile(r"3年生"), "サンネンセイ"),
    (re.compile(r"3年間"), "サンネンカン"),
    (re.compile(r"2人|二人"), "フタリ"),
    (re.compile(r"1人|一人"), "ヒトリ"),
    (re.compile(r"3人|三人"), "サンニン"),
    (re.compile(r"1本"), "イッポン"),
]

_TAGGER = None
_KAKASI = None


def _get_tagger():
    global _TAGGER
    if _TAGGER is None:
        import fugashi
        _TAGGER = fugashi.Tagger()
    return _TAGGER


def _get_kakasi():
    global _KAKASI
    if _KAKASI is None:
        import pykakasi
        _KAKASI = pykakasi.kakasi()
    return _KAKASI


def ja_to_ctc_romaji(text: str, vocab: dict[str, int]) -> str:
    """Convert Japanese spoken text (with speaker tag already stripped) to clean MMS CTC romaji."""
    s = SPEAKER_TAG_RE.sub("", text).strip()
    if not s:
        return ""
    for pat, repl in PHONETIC_OVERRIDES:
        s = pat.sub(repl, s)

    tagger = _get_tagger()
    kakasi = _get_kakasi()
    parts: list[str] = []
    for word in tagger(s):
        surf = word.surface
        if not surf.strip():
            continue
        # Skip pure punctuation
        if re.fullmatch(r"[\s。、！？!?,.\-―—…‥「」『』（）()【】\[\]♪♡♥★☆・：:~～〜\"'“”‘’]+", surf):
            continue
        pos1 = getattr(word.feature, "pos1", "")
        is_particle = pos1 == "助詞"
        pron = getattr(word.feature, "pron", None) or getattr(word.feature, "kana", None)
        if pron and pron != "*" and re.fullmatch(r"[\u3040-\u30ffー]+", pron):
            morae = split_kana_morae(kata_to_hira(pron))
            for i, m in enumerate(morae):
                nxt = morae[i + 1] if i + 1 < len(morae) else None
                parts.append(mora_to_romaji(m, nxt, is_particle=is_particle and len(morae) == 1))
        elif re.fullmatch(r"[A-Za-z]+", surf):
            # English loanword/phrase spoken directly (e.g. "OK", "YES", "LIVE")
            parts.append(surf.lower())
        else:
            # Fallback via pykakasi for unknown kanji / digits / mixed tokens
            for item in kakasi.convert(surf):
                hira = item.get("hira", "")
                if hira and re.fullmatch(r"[\u3040-\u30ffー]+", hira):
                    morae = split_kana_morae(kata_to_hira(hira))
                    for i, m in enumerate(morae):
                        nxt = morae[i + 1] if i + 1 < len(morae) else None
                        parts.append(mora_to_romaji(m, nxt, is_particle=is_particle and len(morae) == 1))
                elif item.get("hepburn"):
                    parts.append(item["hepburn"])
    return _clean_romaji_for_ctc("".join(parts), vocab)


def extract_speaker_cid(line: str) -> int | None:
    m = SPEAKER_TAG_RE.match(line)
    if not m:
        return None
    raw = m.group(1).strip()
    return NAME_TO_CID.get(raw)


def _split_ja_sentences(text: str) -> list[str]:
    """Split a single-speaker Japanese block into natural subtitle phrases (<= ~MAX_JA_PHRASE chars)."""
    text = text.strip()
    if not text:
        return []
    # Keep track of speaker prefix on the first chunk if present
    prefix = ""
    m = SPEAKER_TAG_RE.match(text)
    if m:
        prefix = m.group(0)
        body = text[m.end():].strip()
    else:
        body = text

    if not body:
        return [text]

    # Split after sentence-ending punctuation (keeping closing quotes/brackets attached)
    raw_sents = [s.strip() for s in re.split(r"(?<=[。！？!?])(?=[」』）)\]]?)(?![。！？!?」』）)\]])", body) if s.strip()]
    # Fix closing quotes that got separated at the start of the next sentence
    sents: list[str] = []
    for seg in raw_sents:
        while seg and seg[0] in "」』）)]。！？!?":
            if sents:
                sents[-1] += seg[0]
            seg = seg[1:].lstrip()
        if seg:
            sents.append(seg)

    # Split overly long sentences (> MAX_JA_PHRASE) at commas / ellipses / spaces near the midpoint
    chunks: list[str] = []
    for sent in sents:
        if len(sent) <= MAX_JA_PHRASE:
            chunks.append(sent)
            continue
        # Recursively split near the middle on natural pause punctuation
        queue = [sent]
        while queue:
            cur = queue.pop(0)
            if len(cur) <= MAX_JA_PHRASE:
                chunks.append(cur)
                continue
            mid = len(cur) // 2
            best_idx = -1
            best_dist = 10**9
            for m_p in re.finditer(r"[、,…‥　 ]+", cur):
                idx = m_p.end()
                if idx < 8 or len(cur) - idx < 8:
                    continue
                d = abs(idx - mid)
                if d < best_dist:
                    best_dist = d
                    best_idx = idx
            if best_idx > 0:
                left = cur[:best_idx].strip()
                right = cur[best_idx:].strip()
                queue.insert(0, right)
                queue.insert(0, left)
            else:
                chunks.append(cur)

    # Merge tiny orphan fragments (< 4 non-punct chars) into a neighbor
    merged: list[str] = []
    for ch in chunks:
        core_len = len(re.sub(r"[\s。、！？!?…‥「」『』（）()♪♡・~～〜]", "", ch))
        if core_len < 4 and merged and len(merged[-1]) + len(ch) <= MAX_JA_PHRASE + 8:
            merged[-1] = merged[-1] + ch
        else:
            merged.append(ch)
    if len(merged) > 1:
        core_first = len(re.sub(r"[\s。、！？!?…‥「」『』（）()♪♡・~～〜]", "", merged[0]))
        if core_first < 4:
            merged[1] = merged[0] + merged[1]
            merged.pop(0)

    if prefix and merged:
        merged[0] = prefix + merged[0]
    return merged


def _split_en_sentences(text: str) -> list[str]:
    """Split an English voice block into natural sentences, preserving abbreviations and ellipses."""
    text = text.strip()
    if not text:
        return []
    # Normalize internal newlines to spaces inside a single-speaker block
    flat = re.sub(r"\s*\n+\s*", " ", text)
    # Protect common abbreviations and ellipses from breaking mid-sentence
    protected = re.sub(r"\b(Mr|Mrs|Ms|Dr|St|Jr|Sr|Prof|vs|etc)\.", r"\1<DOT>", flat)
    protected = protected.replace("...", "<ELLIP>")
    protected = protected.replace("…", "<ELLIP2>")
    # Split on sentence-ending punctuation followed by whitespace (optionally after quotes)
    parts = re.split(r'(?<=[.!?])(?:["”’\'])?\s+(?=[A-Z0-9"“‘\'(\[]|\*|[a-z])', protected)
    # Also allow breaking after ellipses when a capitalized new sentence follows
    refined: list[str] = []
    for p in parts:
        sub = re.split(r'(?<=<ELLIP>)\s+(?=[A-Z"“])|(?<=<ELLIP2>)\s+(?=[A-Z"“])', p)
        refined.extend(sub)
    out = [
        p.replace("<DOT>", ".").replace("<ELLIP>", "...").replace("<ELLIP2>", "…").strip()
        for p in refined
        if p.strip()
    ]
    return out or [text]


# Bilingual anchor pairs for monotonic JA<->EN sentence alignment (no external ML needed)
BILINGUAL_ANCHORS: list[tuple[re.Pattern[str], re.Pattern[str]]] = [
    (re.compile(r"沙知|さち"), re.compile(r"\bsachi\b", re.I)),
    (re.compile(r"梢|こず"), re.compile(r"\bkozu(?:e)?\b", re.I)),
    (re.compile(r"綴理|つづ"), re.compile(r"\btsuzu(?:ri)?\b", re.I)),
    (re.compile(r"慈|めぐ"), re.compile(r"\bmegu(?:mi|cchi)?\b", re.I)),
    (re.compile(r"花帆|かほ"), re.compile(r"\bkaho\b", re.I)),
    (re.compile(r"さやか|さや"), re.compile(r"\bsaya(?:ka)?\b", re.I)),
    (re.compile(r"瑠璃乃|るり|ルリ"), re.compile(r"\bruri(?:no|cchi)?\b", re.I)),
    (re.compile(r"吟子|ぎん"), re.compile(r"\bginko\b", re.I)),
    (re.compile(r"小鈴|すず|徒町"), re.compile(r"\b(?:ko)?suzu\b|\bkachimachi\b", re.I)),
    (re.compile(r"姫芽|ひめ"), re.compile(r"\bhime(?:cchi)?\b", re.I)),
    (re.compile(r"泉|いずみ"), re.compile(r"\bizumi\b", re.I)),
    (re.compile(r"セラス"), re.compile(r"\bceras\b", re.I)),
    (re.compile(r"ありがとう"), re.compile(r"\bthank(?:s| you)\b", re.I)),
    (re.compile(r"ごめん|申し訳"), re.compile(r"\bsorry\b|\bapolog", re.I)),
    (re.compile(r"大好き|だいすき"), re.compile(r"\blove\b", re.I)),
    (re.compile(r"先輩|せんぱい|センパイ"), re.compile(r"\bsenpai\b", re.I)),
    (re.compile(r"未来"), re.compile(r"\bfuture\b", re.I)),
    (re.compile(r"過去"), re.compile(r"\bpast\b", re.I)),
    (re.compile(r"夢"), re.compile(r"\bdream", re.I)),
    (re.compile(r"思い出"), re.compile(r"\bmemor(?:y|ies)\b", re.I)),
    (re.compile(r"写真"), re.compile(r"\bphoto", re.I)),
    (re.compile(r"リボン"), re.compile(r"\bribbon\b", re.I)),
    (re.compile(r"桜"), re.compile(r"\bcherry blossom|\bsakura\b", re.I)),
    (re.compile(r"ライブ"), re.compile(r"\blive\b|\bstage\b|\bconcert\b", re.I)),
    (re.compile(r"スクールアイドル"), re.compile(r"\bschool idol", re.I)),
    (re.compile(r"蓮ノ空"), re.compile(r"\bhasunosora\b", re.I)),
    (re.compile(r"DOLLCHESTRA|ドルケストラ"), re.compile(r"\bdollchestra\b", re.I)),
    (re.compile(r"スリーズブーケ|Cerise"), re.compile(r"\bcerise\b", re.I)),
    (re.compile(r"みらくらぱーく|Mira-?Cra"), re.compile(r"\bmira-?cra\b", re.I)),
    (re.compile(r"エーデルノート|Edel\s*Note"), re.compile(r"\bedel\s*note\b", re.I)),
    (re.compile(r"102期"), re.compile(r"\b102(?:nd)?\b", re.I)),
    (re.compile(r"103期"), re.compile(r"\b103(?:rd)?\b", re.I)),
    (re.compile(r"104期"), re.compile(r"\b104(?:th)?\b", re.I)),
    (re.compile(r"105期"), re.compile(r"\b105(?:th)?\b", re.I)),
    (re.compile(r"3年|三年"), re.compile(r"\b(?:3|three)\s+year", re.I)),
    (re.compile(r"2年|二年"), re.compile(r"\b(?:2|two)\s+year", re.I)),
    (re.compile(r"1年|一年"), re.compile(r"\b(?:1|one)\s+year", re.I)),
    (re.compile(r"[？?]"), re.compile(r"\?")),
    (re.compile(r"[！!]"), re.compile(r"!")),
]


def _anchor_cost(ja: str, en: str) -> float:
    """Negative bonus for shared bilingual anchors; positive penalty when a strong anchor is one-sided."""
    score = 0.0
    for idx, (ja_re, en_re) in enumerate(BILINGUAL_ANCHORS):
        h_ja = bool(ja_re.search(ja))
        h_en = bool(en_re.search(en))
        # Member names & proper nouns (first 34 entries) are strong anchors; punctuation (last 2) are soft
        w = 0.25 if idx >= len(BILINGUAL_ANCHORS) - 2 else (1.2 if idx < 12 else 0.7)
        if h_ja and h_en:
            score -= w
        elif h_ja != h_en and idx < 12:
            # One-sided member name is a strong sign of misalignment
            score += 0.9
    return score


def _extract_en_speaker_cid(line: str) -> int | None:
    m = EN_SPEAKER_TAG_RE.match(line)
    if not m:
        return None
    raw = m.group(1).strip().lower()
    if raw in NAME_TO_CID:
        return NAME_TO_CID[raw]
    # Try first token (e.g. "Megu-chan" or "Sachi-senpai")
    first = re.split(r"[\s\-&/]+", raw)[0]
    return NAME_TO_CID.get(first)


def _split_en_speaker_turns(en_text: str) -> list[tuple[int | None, str]]:
    """Split multi-speaker English text into (speaker_cid, text) turns, including inline `Name :` breaks."""
    # First split on newlines, then also split if another known `Name :` appears mid-line
    known = "|".join(sorted({k for k in NAME_TO_CID if k.isascii()}, key=len, reverse=True))
    inline_re = re.compile(rf"(?<=\S)\s+(?=(?:{known})\s*:)", re.I)
    turns: list[tuple[int | None, str]] = []
    for raw_ln in en_text.strip().splitlines():
        ln = raw_ln.strip()
        if not ln:
            continue
        for piece in inline_re.split(ln):
            piece = piece.strip()
            if not piece:
                continue
            cid = _extract_en_speaker_cid(piece)
            if cid is not None or not turns:
                turns.append((cid, piece))
            else:
                # Continuation line of previous speaker
                prev_cid, prev_txt = turns[-1]
                turns[-1] = (prev_cid, f"{prev_txt} {piece}")
    return turns


def _pair_solo_dp(
    ja_timed: list[tuple[float, float, str, int | None]],
    en_text: str,
) -> list[tuple[float, float, str, str, int | None]]:
    """Many-to-many (1:1, 2:1, 1:2, 3:1, 1:3, 2:2) monotonic DP pairing JA phrases with EN sentences."""
    en_sents = _split_en_sentences(en_text)
    N = len(ja_timed)
    M = len(en_sents)
    if N == 1:
        s, e, ja, cid = ja_timed[0]
        return [(s, e, ja, en_text.strip(), cid)]
    if M == 1:
        s0 = ja_timed[0][0]
        e1 = ja_timed[-1][1]
        ja_all = "".join(x[2] for x in ja_timed)
        return [(s0, e1, ja_all, en_sents[0], ja_timed[0][3])]

    ja_texts = [SPEAKER_TAG_RE.sub("", x[2]) for x in ja_timed]
    ja_lens = [max(1, len(t)) for t in ja_texts]
    en_lens = [max(1, len(s)) for s in en_sents]
    ja_tot = sum(ja_lens)
    en_tot = sum(en_lens)
    ja_cum = [0.0]
    for l in ja_lens:
        ja_cum.append(ja_cum[-1] + l / ja_tot)
    en_cum = [0.0]
    for l in en_lens:
        en_cum.append(en_cum[-1] + l / en_tot)

    # Allowed (di, dj) block moves: 1:1 preferred, then 2:1 / 1:2, then 3:1 / 1:3 / 2:2
    MOVES = [
        (1, 1, 0.0),
        (2, 1, 0.14),
        (1, 2, 0.14),
        (2, 2, 0.35),
        (3, 1, 0.36),
        (1, 3, 0.36),
        (4, 1, 0.70),
        (1, 4, 0.70),
    ]

    INF = 1e18
    dp = [[INF] * (M + 1) for _ in range(N + 1)]
    back: list[list[tuple[int, int] | None]] = [[None] * (M + 1) for _ in range(N + 1)]
    dp[0][0] = 0.0

    for i in range(N):
        for j in range(M):
            base = dp[i][j]
            if base >= INF * 0.5:
                continue
            for di, dj, move_pen in MOVES:
                ni, nj = i + di, j + dj
                if ni > N or nj > M:
                    continue
                ja_sub = "".join(ja_texts[i:ni])
                en_sub = " ".join(en_sents[j:nj])
                ja_span = ja_cum[ni] - ja_cum[i]
                en_span = en_cum[nj] - en_cum[j]
                # Length ratio + cumulative position alignment + bilingual anchors
                len_cost = abs(ja_span - en_span) * 3.5 + abs(ja_cum[ni] - en_cum[nj]) * 1.2
                # Slight penalty if a merged block gets overly long for a subtitle (> 72 JP chars or > 170 EN chars)
                long_pen = 0.25 if (di > 1 and len(ja_sub) > 65) or (dj > 1 and len(en_sub) > 160) else 0.0
                anc_cost = _anchor_cost(ja_sub, en_sub)
                cost = base + move_pen + len_cost + long_pen + anc_cost
                if cost < dp[ni][nj]:
                    dp[ni][nj] = cost
                    back[ni][nj] = (i, j)

    if back[N][M] is None:
        # Rare extreme ratio fallback: group into min(N, M) proportional buckets
        s0, e1 = ja_timed[0][0], ja_timed[-1][1]
        return [(s0, e1, "".join(x[2] for x in ja_timed), en_text.strip(), ja_timed[0][3])]

    blocks: list[tuple[int, int, int, int]] = []
    ci, cj = N, M
    while ci > 0 or cj > 0:
        pi, pj = back[ci][cj]  # type: ignore[misc]
        blocks.append((pi, ci, pj, cj))
        ci, cj = pi, pj
    blocks.reverse()

    out: list[tuple[float, float, str, str, int | None]] = []
    for i0, i1, j0, j1 in blocks:
        s0 = ja_timed[i0][0]
        e1 = ja_timed[i1 - 1][1]
        ja_join = "".join(x[2] for x in ja_timed[i0:i1])
        en_join = " ".join(en_sents[j0:j1])
        out.append((s0, e1, ja_join, en_join, ja_timed[i0][3]))
    return out


def pair_ja_en_segments(
    ja_timed: list[tuple[float, float, str, int | None]],
    en_text: str | None,
) -> list[tuple[float, float, str, str, int | None]]:
    """Pair timed Japanese phrases with natural English spans.

    For multi-speaker cues, aligns speaker turns by speaker character ID first (allowing untagged
    interjections like 'ふふっ。' to stay unshifted). Within each speaker turn (or solo cue),
    uses many-to-many monotonic DP with bilingual anchors.
    """
    if not ja_timed:
        return []
    if not en_text or not en_text.strip():
        return [(s, e, ja, "", cid) for s, e, ja, cid in ja_timed]
    if len(ja_timed) == 1:
        s, e, ja, cid = ja_timed[0]
        return [(s, e, ja, en_text.strip(), cid)]

    # Multi-speaker turn alignment when JA has >= 2 speaker tags and EN has speaker tags
    ja_turns: list[tuple[int | None, list[tuple[float, float, str, int | None]]]] = []
    for item in ja_timed:
        has_tag = bool(SPEAKER_TAG_RE.match(item[2]))
        if not ja_turns or has_tag or (item[3] is not None and item[3] != ja_turns[-1][0]):
            ja_turns.append((item[3], [item]))
        else:
            ja_turns[-1][1].append(item)

    en_turns = _split_en_speaker_turns(en_text)
    ja_tagged_count = sum(1 for cid, _ in ja_turns if cid is not None)
    en_tagged_count = sum(1 for cid, _ in en_turns if cid is not None)

    if ja_tagged_count >= 2 and en_tagged_count >= 2:
        # Align ja_turns (len A) to en_turns (len B) by speaker CID using sequence DP
        A, B = len(ja_turns), len(en_turns)
        INF = 1e18
        dp = [[INF] * (B + 1) for _ in range(A + 1)]
        back: list[list[tuple[int, int] | None]] = [[None] * (B + 1) for _ in range(A + 1)]
        dp[0][0] = 0.0
        for i in range(A + 1):
            for j in range(B + 1):
                cur = dp[i][j]
                if cur >= INF * 0.5:
                    continue
                # Match turn i with turn j
                if i < A and j < B:
                    cid_a = ja_turns[i][0]
                    cid_b = en_turns[j][0]
                    if cid_a is not None and cid_b is not None:
                        c = 0.0 if cid_a == cid_b else 5.0
                    elif cid_a is None and cid_b is None:
                        c = 0.2
                    else:
                        c = 1.5
                    if cur + c < dp[i + 1][j + 1]:
                        dp[i + 1][j + 1] = cur + c
                        back[i + 1][j + 1] = (i, j)
                # Skip untagged/omitted JA turn (e.g., "ふふっ。" not translated in EN)
                if i < A:
                    skip_c = 0.6 if ja_turns[i][0] is None else 3.2
                    if cur + skip_c < dp[i + 1][j]:
                        dp[i + 1][j] = cur + skip_c
                        back[i + 1][j] = (i, j)
                # Merge extra EN turn into previous matched JA turn (rare)
                if j < B:
                    skip_c = 3.2
                    if cur + skip_c < dp[i][j + 1]:
                        dp[i][j + 1] = cur + skip_c
                        back[i][j + 1] = (i, j)

        ops: list[tuple[int, int, int, int]] = []
        ci, cj = A, B
        while ci > 0 or cj > 0:
            pi, pj = back[ci][cj]  # type: ignore[misc]
            ops.append((pi, ci, pj, cj))
            ci, cj = pi, pj
        ops.reverse()

        out: list[tuple[float, float, str, str, int | None]] = []
        pending_en: list[str] = []
        for i0, i1, j0, j1 in ops:
            if i1 == i0 and j1 > j0:
                # Extra EN turn with no JA turn: attach to previous output if exists, else buffer
                txt = en_turns[j0][1]
                if out:
                    s, e, ja, en, cid = out[-1]
                    out[-1] = (s, e, ja, f"{en} {txt}".strip(), cid)
                else:
                    pending_en.append(txt)
            elif i1 > i0 and j1 == j0:
                # Unmatched JA turn (e.g. chuckle "ふふっ。")
                for s, e, ja, cid in ja_turns[i0][1]:
                    out.append((s, e, ja, "", cid))
            else:
                turn_en = " ".join([*pending_en, en_turns[j0][1]]).strip()
                pending_en.clear()
                out.extend(_pair_solo_dp(ja_turns[i0][1], turn_en))
        return out

    return _pair_solo_dp(ja_timed, en_text)


def decode_audio_16k(path: Path) -> np.ndarray:
    """Decode a .webm/.ogg/.wav file to 16 kHz mono float32 waveform via ffmpeg."""
    proc = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(path), "-ar", str(SAMPLE_RATE), "-ac", "1", "-f", "s16le", "pipe:1"],
        capture_output=True,
        check=True,
    )
    return np.frombuffer(proc.stdout, dtype=np.int16).astype(np.float32) / 32768.0


class MMSAligner:
    """Loads NextFire/mms-300m-ForcedAligner-karaoke-ja-Latn once on MPS/CUDA/CPU."""

    def __init__(self, model_id: str = DEFAULT_MODEL_ID):
        import torch
        from transformers import AutoModelForCTC, AutoTokenizer, Wav2Vec2FeatureExtractor

        self.torch = torch
        self.device = "mps" if torch.backends.mps.is_available() else ("cuda" if torch.cuda.is_available() else "cpu")
        print(f"[align] loading {model_id} on {self.device} (local cache)...", flush=True)
        self.tokenizer = AutoTokenizer.from_pretrained(model_id, local_files_only=True)
        self.feat_ext = Wav2Vec2FeatureExtractor.from_pretrained(model_id, local_files_only=True)
        self.model = AutoModelForCTC.from_pretrained(model_id, local_files_only=True).to(self.device)
        self.model.eval()
        self.vocab = self.tokenizer.get_vocab()
        self.blank_id = self.tokenizer.pad_token_id if self.tokenizer.pad_token_id is not None else 0

    def emissions(self, waveform: np.ndarray, chunk_s: float = 30.0, overlap_s: float = 4.0) -> tuple[np.ndarray, float]:
        torch = self.torch
        chunk_samples = int(chunk_s * SAMPLE_RATE)
        overlap_samples = int(overlap_s * SAMPLE_RATE)
        step_samples = chunk_samples - 2 * overlap_samples
        total_samples = len(waveform)
        if total_samples < 400:
            raise ValueError("audio too short")

        pieces: list[np.ndarray] = []
        start = 0
        with torch.no_grad():
            while start < total_samples:
                end = min(total_samples, start + chunk_samples)
                seg = waveform[start:end]
                if len(seg) < 400:
                    break
                inputs = self.feat_ext(seg, sampling_rate=SAMPLE_RATE, return_tensors="pt")
                logits = self.model(inputs.input_values.to(self.device)).logits[0]
                log_probs = torch.log_softmax(logits, dim=-1).cpu().numpy()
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
        return full_lp, frame_dur

    def align_cue(self, audio_path: Path, ja_text: str, en_text: str | None) -> list[list[Any]]:
        waveform = decode_audio_16k(audio_path)
        dur = len(waveform) / SAMPLE_RATE

        # Split into natural Japanese phrases (preserving newline speaker turns first!)
        raw_lines = [ln.strip() for ln in ja_text.strip().splitlines() if ln.strip()]
        phrases: list[tuple[str, int | None]] = []
        for ln in raw_lines:
            cid = extract_speaker_cid(ln)
            sub_phrases = _split_ja_sentences(ln)
            for sp in sub_phrases:
                phrases.append((sp, cid))
        if not phrases:
            return [[0.0, round(dur, 2)]]

        # Compute CTC emissions + vocal silence prior
        lp, frame_dur = self.emissions(waveform)
        T = lp.shape[0]
        vocal_db = frame_vocal_db(waveform, T, frame_dur)
        gated_lp = apply_vocal_silence_prior(lp, vocal_db, frame_dur, self.blank_id)

        # Build flat CTC token list with phrase index ranges
        token_ids: list[int] = []
        phrase_ranges: list[tuple[int, int]] = []
        for p_text, _ in phrases:
            rom = ja_to_ctc_romaji(p_text, self.vocab)
            lo = len(token_ids)
            for ch in rom:
                if ch in self.vocab:
                    token_ids.append(self.vocab[ch])
            hi = len(token_ids)
            phrase_ranges.append((lo, hi))

        # Align via Viterbi (fallback to proportional if audio too short or 0 tokens)
        ja_timed: list[tuple[float, float, str, int | None]] = []
        if token_ids and T >= len(token_ids):
            try:
                spans = viterbi_ctc_align(gated_lp, token_ids, self.blank_id)
                for idx, ((p_text, cid), (lo, hi)) in enumerate(zip(phrases, phrase_ranges)):
                    if hi > lo:
                        s_t = spans[lo][0] * frame_dur
                        e_t = spans[hi - 1][1] * frame_dur
                    else:
                        prev_e = ja_timed[-1][1] if ja_timed else 0.0
                        s_t = prev_e
                        e_t = min(dur, prev_e + 0.5)
                    ja_timed.append((s_t, e_t, p_text, cid))
            except ValueError:
                ja_timed = []

        if not ja_timed:
            # Fallback: proportional over active vocal span
            active = np.where(vocal_db > -38.0)[0]
            v_start = float(active[0] * frame_dur) if len(active) else 0.0
            v_end = float((active[-1] + 1) * frame_dur) if len(active) else dur
            v_span = max(0.2, v_end - v_start)
            weights = [max(1, len(p[0])) for p in phrases]
            tot_w = sum(weights)
            cur = v_start
            for (p_text, cid), w in zip(phrases, weights):
                nxt = cur + v_span * (w / tot_w)
                ja_timed.append((cur, nxt, p_text, cid))
                cur = nxt

        # Pair with English spans (merging JA phrases cleanly when EN has fewer clauses)
        paired = pair_ja_en_segments(ja_timed, en_text)

        # Apply clean subtitle timing hygiene (non-overlapping, slight lead-in/out, min duration)
        cleaned: list[tuple[float, float, str, str, int | None]] = []
        for i, (s, e, ja, en, cid) in enumerate(paired):
            prev_e = cleaned[-1][1] if cleaned else 0.0
            nxt_s = paired[i + 1][0] if i + 1 < len(paired) else dur
            s2 = max(prev_e, s - LEAD_IN_S)
            e2 = min(nxt_s, e + LEAD_OUT_S)
            if e2 - s2 < MIN_CUE_S:
                e2 = min(nxt_s, max(e2, s2 + MIN_CUE_S))
            if e2 <= s2:
                e2 = min(dur, s2 + 0.2)
            # Round to 2 decimals while maintaining monotonicity
            s_r = round(max(0.0, s2), 2)
            e_r = round(min(dur, max(s_r + 0.1, e2)), 2)
            if cleaned and s_r < cleaned[-1][1]:
                s_r = cleaned[-1][1]
                e_r = max(e_r, round(min(dur, s_r + 0.1), 2))
            cleaned.append((s_r, e_r, ja, en, cid))

        # Compact encoding: single-phrase cue omits redundant text unless multi-speaker cid needed
        if len(cleaned) == 1:
            s_r, e_r, _, _, cid = cleaned[0]
            return [[s_r, e_r, cid]] if cid is not None else [[s_r, e_r]]

        result: list[list[Any]] = []
        for s_r, e_r, ja, en, cid in cleaned:
            row: list[Any] = [s_r, e_r, ja] if en_text is None else [s_r, e_r, ja, en]
            if cid is not None:
                row.append(cid)
            result.append(row)
        return result


def resolve_audio_path(series: int, voice_entry: list[Any]) -> Path | None:
    cue = voice_entry[0]
    in_gacha = len(voice_entry) >= 3 and voice_entry[2] == 1
    if in_gacha:
        p = STORE_GACHA / "voice" / f"{series}_{cue[-1]}.webm"
        if p.exists():
            return p
    p = STORE_GACHA / "card-voice" / str(series) / f"{cue}.webm"
    return p if p.exists() else None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cards", nargs="*", type=int, help="Specific card series IDs to align")
    ap.add_argument("--force", action="store_true", help="Re-align even if per-card cache exists")
    ap.add_argument("--no-write-merged", action="store_true", help="Skip writing data_cache/card_voice_subs.json")
    ap.add_argument("--ja-only", action="store_true", help="Japanese alone, each phrase timed on its own (card_voice_subs_ja.json)")
    args = ap.parse_args()

    ja_all = json.loads(VOICES_JA.read_text(encoding="utf-8"))["cards"]
    en_all = {} if args.ja_only else json.loads(VOICES_EN.read_text(encoding="utf-8"))["cards"]
    cache_dir = CACHE_DIR.with_name("voice_subs_ja") if args.ja_only else CACHE_DIR
    out_path = OUT_PATH.with_name("card_voice_subs_ja.json") if args.ja_only else OUT_PATH
    cache_dir.mkdir(parents=True, exist_ok=True)

    card_files = sorted(CARDS_DIR.glob("*.json"))
    if args.cards:
        wanted = set(args.cards)
        card_files = [p for p in card_files if int(p.stem) in wanted]

    # Collect cards needing alignment
    todo: list[tuple[int, dict[str, Any]]] = []
    cached_count = 0
    for p in card_files:
        series = int(p.stem)
        d = json.loads(p.read_text(encoding="utf-8"))
        if not d.get("voices"):
            continue
        cache_p = cache_dir / f"{series}.json"
        if cache_p.exists() and not args.force:
            cached_count += 1
            continue
        todo.append((series, d))

    print(f"[align] {len(todo)} cards to align ({cached_count} already cached)", flush=True)

    if todo:
        aligner = MMSAligner()
        t0 = time.time()
        cues_done = 0
        audio_sec_done = 0.0
        for idx, (series, d) in enumerate(todo, 1):
            s_str = str(series)
            ja_map = ja_all.get(s_str, {})
            en_map = en_all.get(s_str, {}).get("t", {})
            vlen_map = d.get("voiceLen", {})
            card_out: dict[str, list[list[Any]]] = {}
            for v in d["voices"]:
                cue = v[0]
                ja_txt = ja_map.get(cue)
                if not ja_txt:
                    continue
                audio_p = resolve_audio_path(series, v)
                if not audio_p:
                    continue
                card_out[cue] = aligner.align_cue(audio_p, ja_txt, None if args.ja_only else en_map.get(cue))
                cues_done += 1
                audio_sec_done += float(vlen_map.get(cue, 0.0))

            (cache_dir / f"{series}.json").write_text(
                json.dumps(card_out, ensure_ascii=False, separators=(",", ":")) + "\n",
                encoding="utf-8",
            )
            if idx % 10 == 0 or idx == len(todo):
                dt = time.time() - t0
                rtf = audio_sec_done / max(dt, 0.01)
                rem_cards = len(todo) - idx
                eta_m = (dt / idx) * rem_cards / 60.0
                print(
                    f"  [{idx:3d}/{len(todo)}] series={series} cues={cues_done} "
                    f"audio={audio_sec_done/60:.1f}m wall={dt:.1f}s ({rtf:.1f}x RT) ETA={eta_m:.1f}m",
                    flush=True,
                )

    if args.no_write_merged:
        return

    # Merge all cached cards into data_cache/card_voice_subs.json
    merged: dict[str, Any] = {}
    total_cues = 0
    total_segs = 0
    for cp in sorted(cache_dir.glob("*.json")):
        data = json.loads(cp.read_text(encoding="utf-8"))
        if data:
            merged[cp.stem] = data
            total_cues += len(data)
            total_segs += sum(len(segs) for segs in data.values())

    doc = {
        "aligner": DEFAULT_MODEL_ID,
        "cards": merged,
    }
    out_path.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    size_mb = out_path.stat().st_size / (1024 * 1024)
    print(f"[align] wrote {out_path.relative_to(ROOT)}: {len(merged)} cards, {total_cues} cues, {total_segs} segments ({size_mb:.2f} MB)", flush=True)


if __name__ == "__main__":
    main()
