#!/usr/bin/env python3
"""Card voice subtitles (4,216 cues across 538 cards): the Japanese timed to the voice, the English cut to fit it.

`--ja-only` forced-aligns the Japanese transcript to each voice file with the Fes×LIVE karaoke aligner
(`NextFire/mms-300m-ForcedAligner-karaoke-ja-Latn` + the vectorized Viterbi CTC alignment from
`scripts/karaoke_align.py`), without Demucs since card voices are dry. It writes `data_cache/card_voice_subs_ja.json`
(per-card checkpoints in `.inspect-tmp/card-voices-cache/voice_subs_ja/`): `[start, end, ja]` or
`[start, end, ja, speaker_cid]` per phrase, `[[start, end]]` / `[[start, end, speaker_cid]]` for a one-phrase cue
(the page shows the whole line). It's what main's build uses.

Without it, the script writes the beta's `data_cache/card_voice_subs.json` from that file, no audio needed: the same
phrases and timings, each with its own piece of the English line (`data_cache/card_voices_en.json`) as a 4th element,
`[start, end, ja, en(, speaker_cid)]`. The Japanese phrasing is the source of truth (no phrase is merged or moved);
the English is cut at its word boundaries to match (`_split_en_to_phrases`), helped by a multilingual sentence
embedding (`sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2`) that scores what each piece means against
its phrase. Lines with several speakers pair speaker turns first.

Usage:
  uv run --group karaoke scripts/align_card_voices.py --ja-only [--cards 1022527 …]   # Japanese timing (GPU, ~14 min)
  uv run --group karaoke scripts/align_card_voices.py [--cards …]                     # English onto it (~minutes)
"""
from __future__ import annotations

import argparse
import bisect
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
VOICE_SUBS_JA = ROOT / "data_cache" / "card_voice_subs_ja.json"
CACHE_DIR = DATA / ".inspect-tmp" / "card-voices-cache" / "voice_subs_ja"
STORE_GACHA = DATA / "public" / "assets" / "gacha"

# Subtitle timing hygiene (seconds)
LEAD_IN_S = 0.08
LEAD_OUT_S = 0.22
MIN_CUE_S = 0.45
MAX_JA_PHRASE = 42

# Speaker tag detection for multi-speaker cards (e.g. "(沙知) ...", "(花帆) ...", "(梢・綴理) ...")
SPEAKER_TAG_RE = re.compile(r"^\s*[（(]([^)）]{1,16})[)）]\s*")
# LLLLVoices' "Kozue: …" and the AI translations' "(Kozue) …" / "(Kozue, Tsuzuri & Megumi) …" / "(Everyone) …"
EN_SPEAKER_TAG_RE = re.compile(r"^\s*(?:[（(]([A-Za-z][A-Za-z\s&・/,'\-]{1,60}?)[)）]|([A-Za-z][A-Za-z\s&・/]{1,24}?)\s*:)\s*")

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


def _extract_en_speaker_cid(line: str) -> int | None:
    m = EN_SPEAKER_TAG_RE.match(line)
    if not m:
        return None
    raw = (m.group(1) or m.group(2)).strip().lower()
    if raw in NAME_TO_CID:
        return NAME_TO_CID[raw]
    # Try first token (e.g. "Megu-chan" or "Sachi-senpai")
    first = re.split(r"[\s\-&/]+", raw)[0]
    return NAME_TO_CID.get(first)


def _split_en_speaker_turns(en_text: str) -> list[tuple[int | None, str]]:
    """Split multi-speaker English text into (speaker_cid, text) turns, including inline `Name :` breaks."""
    # First split on newlines, then also split if another known `Name :` appears mid-line
    known = "|".join(sorted({k for k in NAME_TO_CID if k.isascii()}, key=len, reverse=True))
    inline_re = re.compile(rf"(?<=\S)\s+(?=(?:{known})\s*:|\((?:{known})\b)", re.I)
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
            # a tag starts a turn even when it names no one member ("(Everyone)"), as (全員) does in the Japanese
            if cid is not None or EN_SPEAKER_TAG_RE.match(piece) or not turns:
                turns.append((cid, piece))
            else:
                # Continuation line of previous speaker
                prev_cid, prev_txt = turns[-1]
                turns[-1] = (prev_cid, f"{prev_txt} {piece}")
    return turns


JA_SENT_END_RE = re.compile(r"[。！？!?♪♡～〜ー]+[」』）)]*$|[」』]$")
JA_ASK_RE = re.compile(r"[？?][」』）)]*$")
EN_SENT_END_RE = re.compile(r"(?:[.!?]|\.\.\.|…)[\"”’'»)\]*]*$")
EN_CLAUSE_END_RE = re.compile(r"[,;:—–\-][\"”’')\]]*$|(?:\.\.\.|…|‥)$")
# not ’: it's an apostrophe far more often (givin’, girls’); a quote closed after . ! ? is a sentence end anyway
EN_QUOTE_END_RE = re.compile(r"[\"”»]$")
EN_ABBREV_RE = re.compile(r"^[\"“‘(]*(?:Mr|Mrs|Ms|Dr|St|Jr|Sr|Prof|vs|etc)\.$")
EN_CONJ_RE = re.compile(
    r"^(?:and|but|so|because|since|when|while|if|or|though|although|even|until|before|after|then|that|which|who|"
    r"where|as)$",
    re.I,
)
# words that lead into the next one: a cut after them leaves half a phrase ("make this the" | "best show")
EN_LEADS_ON_RE = re.compile(
    r"^(?:the|a|an|my|your|his|her|our|their|its|this|these|those|of|to|in|on|at|for|with|from|by|into|about|"
    r"i|i[’']ll|i[’']m|i[’']d|i[’']ve|we|you|they|he|she|it|is|are|was|were|be|been|am|will|would|can|could|"
    r"should|must|have|has|had|do|does|did|not|very|so|such|more|most|keep|kept|really|just|even)$|[’']s$",
    re.I,
)

# A piece's share of the English against its phrase's share of the Japanese (both by characters), at every cut
EN_DRIFT_W = 2.5
EN_RATIO_W = 1.5
EMPTY_PIECE_COST = 4.0
# how much a piece's meaning matching its phrase counts (cosine similarity, `_similarities`)
EN_SEM_W = 4.0


def _split_en_to_phrases(ja_texts: list[str], en_text: str) -> list[str]:
    """Cut one English translation into len(ja_texts) pieces, in order, one per Japanese phrase.

    The Japanese phrasing is the source of truth: no phrase is merged or moved, the English is re-broken to match.
    A monotonic DP over the English word boundaries: each cut is scored by how good a break it is (a sentence end
    best, then a clause mark, then before a conjunction, then any word), whether it agrees with how its phrase ends
    (。 / ？ against . / ?, 、 against a comma), how far the English has drifted from the Japanese by length, and
    the bilingual anchors (names, quotes, ?/!) a piece shares with its phrase.
    """
    n = len(ja_texts)
    flat = re.sub(r"\s+", " ", en_text).strip()
    # a speaker's name (`Kaho : `) isn't something said: it goes in front of the first piece
    tag = EN_SPEAKER_TAG_RE.match(flat)
    prefix = tag.group(0) if tag else ""
    # words keep what follows them (a space, or nothing after a dash: "it—thought" can be cut after the dash)
    words = re.findall(r".+?(?:\s+|—+|$)", flat[len(prefix):])
    if n == 1 or not words:
        return [prefix + "".join(words).strip()] + [""] * (n - 1)
    pieces = _cut_words(ja_texts, words)
    return [prefix + pieces[0]] + pieces[1:]


def _cut_words(ja_texts: list[str], words: list[str]) -> list[str]:
    n = len(ja_texts)
    w_count = len(words)

    ja_core = [SPEAKER_TAG_RE.sub("", t) for t in ja_texts]
    ja_lens = [max(1.0, len(re.sub(r"[\s。、！？!?…‥「」『』（）()・]", "", t))) for t in ja_core]
    ja_tot = sum(ja_lens)
    ja_cum = [0.0]
    for ln in ja_lens:
        ja_cum.append(ja_cum[-1] + ln / ja_tot)
    en_lens = [len(w) for w in words]
    en_tot = sum(en_lens)
    en_cum = [0.0]
    for ln in en_lens:
        en_cum.append(en_cum[-1] + ln / en_tot)

    # Break quality after word k-1 (cut at k, 1 <= k < w_count); the line's end is a perfect break
    def break_cost(k: int) -> tuple[float, str]:
        if k >= w_count:
            return 0.0, "sent"
        prev, nxt = words[k - 1].rstrip(), words[k].strip()
        if EN_ABBREV_RE.match(prev):
            return 1.8, "word"
        if EN_SENT_END_RE.search(prev):
            return 0.0, "sent"
        if EN_QUOTE_END_RE.search(prev):
            return 0.2, "sent"
        if EN_CLAUSE_END_RE.search(prev):
            return 0.45, "clause"
        if EN_LEADS_ON_RE.search(prev.strip("\"“‘(")):
            return 3.0, "word"
        if EN_CONJ_RE.match(re.sub(r"[^A-Za-z]", "", nxt)) or nxt[:1] in "“\"‘(":
            return 1.1, "word"
        return 1.8, "word"

    breaks = [(0.0, "sent")] + [break_cost(k) for k in range(1, w_count + 1)]

    # Anchor hits per word (prefix counts), matched on the whole line so multi-word patterns count
    starts: list[int] = []
    pos = 0
    flat = "".join(words)
    for w in words:
        starts.append(pos)
        pos += len(w)
    n_anc = len(BILINGUAL_ANCHORS)
    # only the anchors this line has on either side (most of the list never shows up)
    used = [
        a for a, (ja_re, en_re) in enumerate(BILINGUAL_ANCHORS)
        if en_re.search(flat) or any(ja_re.search(t) for t in ja_core)
    ]
    en_hits: dict[int, list[int]] = {}
    for a in used:
        marks = [0] * w_count
        for m in BILINGUAL_ANCHORS[a][1].finditer(flat):
            marks[max(0, bisect.bisect_right(starts, m.start()) - 1)] = 1
        acc = [0]
        for mk in marks:
            acc.append(acc[-1] + mk)
        en_hits[a] = acc
    ja_hits = [{a: bool(BILINGUAL_ANCHORS[a][0].search(t)) for a in used} for t in ja_core]

    def anchor_cost(i: int, j: int, k: int) -> float:
        score = 0.0
        for a in used:
            h_en = en_hits[a][k] > en_hits[a][j]
            h_ja = ja_hits[i][a]
            w = 0.25 if a >= n_anc - 2 else (0.8 if a < 12 else 0.45)
            if h_ja and h_en:
                score -= w
            elif h_ja != h_en and a < 12:
                score += 0.35
        return score

    def end_agreement(i: int, kind: str, k: int) -> float:
        ja = ja_core[i].rstrip()
        if i == n - 1:
            return 0.0
        ja_sent = bool(JA_SENT_END_RE.search(ja))
        cost = 0.0
        if ja_sent and kind != "sent":
            cost += 0.8 if kind == "clause" else 1.2
        elif not ja_sent and kind == "sent":
            cost += 0.15
        if JA_ASK_RE.search(ja) and k > 0 and words[k - 1].strip().rstrip("\"”’')").endswith("?"):
            cost -= 0.3
        return cost

    # Cuts go at punctuation or before a conjunction; any word boundary only when those are too few for the phrases
    # (also allowing them inside long runs, 2026-12-29: 46 fewer empty phrases but 243 more mid-clause cuts, 5x slower)
    cands = [k for k in range(w_count + 1) if k in (0, w_count) or breaks[k][0] <= 1.1]
    if len(cands) < n + 1:
        cands = list(range(w_count + 1))
    pos_of = {k: ci for ci, k in enumerate(cands)}

    def max_span(i: int) -> int:
        # a piece runs to at most four times its phrase's share of the line (plus a few words)
        return int(w_count * 4 * ja_lens[i] / ja_tot) + 4

    spans = {
        (j, k) for ci, j in enumerate(cands) for k in cands[ci + 1:]
        if k - j <= max(max_span(i) for i in range(n)) or k == w_count
    }
    sim = _similarities(ja_core, {jk: "".join(words[jk[0]:jk[1]]).strip() for jk in spans})

    INF = float("inf")
    m = len(cands)
    dp = [[INF] * m for _ in range(n + 1)]
    back = [[-1] * m for _ in range(n + 1)]
    dp[0][0] = 0.0
    for i in range(n):
        last = i == n - 1
        for cj in range(m):
            base = dp[i][cj]
            if base == INF:
                continue
            j = cands[cj]
            lim = j + max_span(i)
            k_range = [w_count] if last else [k for k in cands[cj:] if k <= lim]
            for k in k_range:
                if k == j:
                    cost = EMPTY_PIECE_COST + EN_DRIFT_W * abs(en_cum[k] - ja_cum[i + 1])
                else:
                    piece = en_cum[k] - en_cum[j]
                    share = ja_lens[i] / ja_tot
                    ratio = abs(math.log(max(piece, 1e-3) / share))
                    bc, kind = breaks[k]
                    cost = (
                        bc
                        + EN_DRIFT_W * abs(en_cum[k] - ja_cum[i + 1])
                        + EN_RATIO_W * ratio
                        + end_agreement(i, kind, k)
                        + anchor_cost(i, j, k)
                        - EN_SEM_W * sim[i].get((j, k), 0.0)
                    )
                ck = pos_of[k]
                if base + cost < dp[i + 1][ck]:
                    dp[i + 1][ck] = base + cost
                    back[i + 1][ck] = cj

    cuts = [m - 1]
    for i in range(n, 0, -1):
        cuts.append(back[i][cuts[-1]])
    cuts = [cands[c] for c in reversed(cuts)]
    return ["".join(words[cuts[i]:cuts[i + 1]]).strip() for i in range(n)]


EMBED_MODEL_ID = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
# pinned, and loaded from the local Hugging Face cache only (fetch it once with `huggingface_hub.snapshot_download`)
EMBED_REVISION = "e8f8c211226b894fcb81acc59f3b34ba3efd5f42"
_EMBEDDER = None


class _Embedder:
    """Multilingual sentence embeddings (mean-pooled MiniLM, trained on parallel text)."""

    def __init__(self) -> None:
        import torch
        from transformers import AutoModel, AutoTokenizer

        self.torch = torch
        self.device = "mps" if torch.backends.mps.is_available() else "cpu"
        kw = {"revision": EMBED_REVISION, "local_files_only": True}
        self.tok = AutoTokenizer.from_pretrained(EMBED_MODEL_ID, **kw)
        self.model = AutoModel.from_pretrained(EMBED_MODEL_ID, **kw).to(self.device).eval()

    def embed(self, texts: list[str]) -> dict[str, np.ndarray]:
        todo = sorted(set(texts), key=len)
        torch = self.torch
        vecs: dict[str, np.ndarray] = {}
        for b in range(0, len(todo), 128):
            batch = todo[b:b + 128]
            enc = self.tok(batch, padding=True, truncation=True, max_length=128, return_tensors="pt").to(self.device)
            with torch.no_grad():
                out = self.model(**enc).last_hidden_state
            mask = enc["attention_mask"].unsqueeze(-1).float()
            vec = (out * mask).sum(1) / mask.sum(1).clamp(min=1e-9)
            vec = torch.nn.functional.normalize(vec, dim=-1).cpu().numpy()
            vecs.update(zip(batch, vec))
        return vecs


def _similarities(ja_texts: list[str], pieces: dict[tuple[int, int], str]) -> list[dict[tuple[int, int], float]]:
    """Cosine similarity of every Japanese phrase with every candidate English piece."""
    global _EMBEDDER
    if _EMBEDDER is None:
        _EMBEDDER = _Embedder()
    vecs = _EMBEDDER.embed([*ja_texts, *pieces.values()])
    keys = list(pieces)
    if not keys:
        return [{} for _ in ja_texts]
    en_mat = np.stack([vecs[pieces[k]] for k in keys])
    out = []
    for t in ja_texts:
        sims = en_mat @ vecs[t]
        out.append(dict(zip(keys, sims.tolist())))
    return out


def _pair_solo_dp(
    ja_timed: list[tuple[float, float, str, int | None]],
    en_text: str,
) -> list[tuple[float, float, str, str, int | None]]:
    """Each Japanese phrase keeps its timing and gets its own piece of the English (`_split_en_to_phrases`)."""
    pieces = _split_en_to_phrases([x[2] for x in ja_timed], en_text)
    return [(s, e, ja, en, cid) for (s, e, ja, cid), en in zip(ja_timed, pieces)]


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
        if pending_en:
            # English turns before any Japanese one was matched, and none matched after: keep them on the first phrase
            s, e, ja, en, cid = out[0]
            out[0] = (s, e, ja, " ".join([*pending_en, en]).strip(), cid)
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

    def align_cue(self, audio_path: Path, ja_text: str) -> list[list[Any]]:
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

        paired = ja_timed

        # Apply clean subtitle timing hygiene (non-overlapping, slight lead-in/out, min duration)
        cleaned: list[tuple[float, float, str, int | None]] = []
        for i, (s, e, ja, cid) in enumerate(paired):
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
            cleaned.append((s_r, e_r, ja, cid))

        # Compact encoding: single-phrase cue omits redundant text unless multi-speaker cid needed
        if len(cleaned) == 1:
            s_r, e_r, _, cid = cleaned[0]
            return [[s_r, e_r, cid]] if cid is not None else [[s_r, e_r]]

        result: list[list[Any]] = []
        for s_r, e_r, ja, cid in cleaned:
            row: list[Any] = [s_r, e_r, ja]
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


def pair_english(cards: list[int] | None) -> None:
    """Write card_voice_subs.json: the Japanese alignment as it is, each phrase given its piece of the English."""
    ja_doc = json.loads(VOICE_SUBS_JA.read_text(encoding="utf-8"))
    en_all = json.loads(VOICES_EN.read_text(encoding="utf-8"))["cards"]
    old = json.loads(OUT_PATH.read_text(encoding="utf-8"))["cards"] if OUT_PATH.exists() else {}
    merged: dict[str, Any] = {}
    t0 = time.time()
    n_cues = n_rows = n_empty = 0
    for s_str, cues in ja_doc["cards"].items():
        if cards and int(s_str) not in cards:
            if s_str in old:
                merged[s_str] = old[s_str]
            continue
        en_map = en_all.get(s_str, {}).get("t", {})
        out: dict[str, list[list[Any]]] = {}
        for cue, rows in cues.items():
            if len(rows) == 1:
                out[cue] = rows  # one phrase: the page shows the whole line (voiceText / voiceEn)
                continue
            timed = [(r[0], r[1], r[2], r[3] if len(r) > 3 else None) for r in rows]
            paired = pair_ja_en_segments(timed, en_map.get(cue))
            assert [p[2] for p in paired] == [t[2] for t in timed], (s_str, cue)
            out[cue] = [[s, e, ja, en, *([cid] if cid is not None else [])] for s, e, ja, en, cid in paired]
            n_cues += 1
            n_rows += len(paired)
            n_empty += sum(1 for p in paired if not p[3])
        merged[s_str] = out
    OUT_PATH.write_text(
        json.dumps({"aligner": ja_doc["aligner"], "cards": merged}, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    print(
        f"[pair] wrote {OUT_PATH.relative_to(ROOT)}: {n_cues} lines of several phrases, {n_rows} phrases "
        f"({n_empty} without English) in {time.time() - t0:.0f} s",
        flush=True,
    )


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cards", nargs="*", type=int, help="Specific card series IDs")
    ap.add_argument("--force", action="store_true", help="With --ja-only: re-align even if per-card cache exists")
    ap.add_argument("--no-write-merged", action="store_true", help="With --ja-only: skip writing card_voice_subs_ja.json")
    ap.add_argument("--ja-only", action="store_true", help="Align the Japanese to the audio (card_voice_subs_ja.json)")
    args = ap.parse_args()

    if not args.ja_only:
        if args.force or args.no_write_merged:
            ap.error("--force and --no-write-merged are for --ja-only (the English pairing reads no audio)")
        pair_english(args.cards)
        return

    ja_all = json.loads(VOICES_JA.read_text(encoding="utf-8"))["cards"]
    cache_dir = CACHE_DIR
    out_path = VOICE_SUBS_JA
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
                card_out[cue] = aligner.align_cue(audio_p, ja_txt)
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

    # Merge all cached cards into data_cache/card_voice_subs_ja.json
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
