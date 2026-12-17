#!/usr/bin/env python3
"""Fetch and normalize Fes×LIVE song lyrics from Love Live! Wiki into data_cache/lyrics/<songId>.json.

Uses the Love Live! Wiki MediaWiki API (https://love-live.fandom.com/api.php) to pull a song's
Kanji and Romaji lyrics, preserves explicit ateji / poetic readings (e.g. `夢(ドリーム)`,
`生命(いのち)`, `{{Ruby|夢|ドリーム}}`), splits leading/trailing punctuation cleanly into inert
`pre`/`post` fields, and builds mora-aligned Kanji+Furigana and Romaji runs ready for
`scripts/karaoke_align.py`.

Usage:
  uv run --group karaoke scripts/karaoke_lyrics.py --song-id 882 --title "EdelinieN"
  uv run --group karaoke scripts/karaoke_lyrics.py --live fes-20260330 --songs 882 502
  uv run --group karaoke scripts/karaoke_lyrics.py --from-file raw.json --song-id 502
"""
from __future__ import annotations

import argparse
import html
import json
import re
import sys
import unicodedata
from pathlib import Path
from typing import Any
from urllib.parse import quote
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / "data_cache" / "lyrics"
WIKI_API = "https://love-live.fandom.com/api.php"
WIKI_PAGE_BASE = "https://love-live.fandom.com/wiki/"

# ---------------------------------------------------------------------------
# Character & Japanese kana / mora / Hepburn romaji utilities
# ---------------------------------------------------------------------------

HIRA_START, HIRA_END = 0x3041, 0x3096
KATA_START, KATA_END = 0x30A1, 0x30F6
SMALL_DIGRAPH_KANA = set("ゃゅょぁぃぅぇぉャュョァィゥェォゎヮ")
SOKUON = set("っッ")
CHOON = "ー"
LEAD_PUNCT = set("「『（([【〈《“‘\"'♪★☆♥♡・…‥,、。!！?？~～〜 ")
TRAIL_PUNCT = set("」』）)]】〉》”’\"'♪★☆♥♡・…‥,、。!！?？~～〜.,:; ")


def is_kanji(ch: str) -> bool:
    cp = ord(ch)
    return (0x4E00 <= cp <= 0x9FFF) or (0x3400 <= cp <= 0x4DBF) or (0xF900 <= cp <= 0xFAFF) or ch in "々〆ヶ"


def is_kana(ch: str) -> bool:
    cp = ord(ch)
    return (HIRA_START <= cp <= 0x309F) or (KATA_START <= cp <= 0x30FF) or ch == CHOON


def has_kanji(s: str) -> bool:
    return any(is_kanji(c) for c in s)


def kata_to_hira(s: str) -> str:
    out = []
    for ch in s:
        cp = ord(ch)
        if KATA_START <= cp <= KATA_END:
            out.append(chr(cp - 0x60))
        else:
            out.append(ch)
    return "".join(out)


# Standard Hepburn table (hiragana -> romaji)
_HEPBURN_2: dict[str, str] = {
    "きゃ": "kya", "きゅ": "kyu", "きょ": "kyo",
    "ぎゃ": "gya", "ぎゅ": "gyu", "ぎょ": "gyo",
    "しゃ": "sha", "しゅ": "shu", "しょ": "sho", "しぇ": "she",
    "じゃ": "ja", "じゅ": "ju", "じょ": "jo", "じぇ": "je",
    "ちゃ": "cha", "ちゅ": "chu", "ちょ": "cho", "ちぇ": "che",
    "ぢゃ": "ja", "ぢゅ": "ju", "ぢょ": "jo",
    "にゃ": "nya", "にゅ": "nyu", "にょ": "nyo",
    "ひゃ": "hya", "ひゅ": "hyu", "ひょ": "hyo",
    "びゃ": "bya", "びゅ": "byu", "びょ": "byo",
    "ぴゃ": "pya", "ぴゅ": "pyu", "ぴょ": "pyo",
    "みゃ": "mya", "みゅ": "myu", "みょ": "myo",
    "りゃ": "rya", "りゅ": "ryu", "りょ": "ryo",
    "ふぁ": "fa", "ふぃ": "fi", "ふぇ": "fe", "ふぉ": "fo",
    "てぃ": "ti", "でぃ": "di", "とぅ": "tu", "どぅ": "du",
    "うぃ": "wi", "うぇ": "we", "うぉ": "wo",
    "ゔぁ": "va", "ゔぃ": "vi", "ゔぇ": "ve", "ゔぉ": "vo",
    "つぁ": "tsa", "つぃ": "tsi", "つぇ": "tse", "つぉ": "tso",
    "くぁ": "kwa", "ぐぁ": "gwa",
}

_HEPBURN_1: dict[str, str] = {
    "あ": "a", "い": "i", "う": "u", "え": "e", "お": "o",
    "か": "ka", "き": "ki", "く": "ku", "け": "ke", "こ": "ko",
    "が": "ga", "ぎ": "gi", "ぐ": "gu", "げ": "ge", "ご": "go",
    "さ": "sa", "し": "shi", "す": "su", "せ": "se", "そ": "so",
    "ざ": "za", "じ": "ji", "ず": "zu", "ぜ": "ze", "ぞ": "zo",
    "た": "ta", "ち": "chi", "つ": "tsu", "て": "te", "と": "to",
    "だ": "da", "ぢ": "ji", "づ": "zu", "で": "de", "ど": "do",
    "な": "na", "に": "ni", "ぬ": "nu", "ね": "ne", "の": "no",
    "は": "ha", "ひ": "hi", "ふ": "fu", "へ": "he", "ほ": "ho",
    "ば": "ba", "び": "bi", "ぶ": "bu", "べ": "be", "ぼ": "bo",
    "ぱ": "pa", "ぴ": "pi", "ぷ": "pu", "ぺ": "pe", "ぽ": "po",
    "ま": "ma", "み": "mi", "む": "mu", "め": "me", "も": "mo",
    "や": "ya", "ゆ": "yu", "よ": "yo",
    "ら": "ra", "り": "ri", "る": "ru", "れ": "re", "ろ": "ro",
    "わ": "wa", "ゐ": "i", "ゑ": "e", "を": "o", "ん": "n",
    "ゔ": "vu",
    "ぁ": "a", "ぃ": "i", "ぅ": "u", "ぇ": "e", "ぉ": "o",
    "ゃ": "ya", "ゅ": "yu", "ょ": "yo", "ゎ": "wa",
}


def split_kana_morae(kana: str) -> list[str]:
    """Split a kana string into Japanese karaoke morae.

    Digraphs (きゃ, ティ, etc.) stay one mora. Prolonged vowel marks `ー` attach to the preceding
    mora so the karaoke wipe stretches smoothly over the held vowel (e.g. ドリーム -> ド, リー, ム).
    Small tsu `っ`/`ッ` attaches to the preceding mora when mid-word (e.g. いっしょ -> いっ, しょ)
    or stands alone if leading/trailing.
    """
    raw: list[str] = []
    i = 0
    n = len(kana)
    while i < n:
        ch = kana[i]
        if i + 1 < n and kana[i + 1] in SMALL_DIGRAPH_KANA:
            raw.append(kana[i : i + 2])
            i += 2
        else:
            raw.append(ch)
            i += 1

    morae: list[str] = []
    for unit in raw:
        if unit == CHOON and morae:
            morae[-1] += unit
        elif unit in SOKUON and morae and not morae[-1].endswith(tuple(SOKUON)):
            morae[-1] += unit
        else:
            morae.append(unit)
    return morae


def mora_to_romaji(mora: str, next_mora: str | None = None, is_particle: bool = False) -> str:
    """Convert a single kana mora (possibly ending with っ/ー) into Hepburn romaji."""
    h = kata_to_hira(mora)
    if is_particle:
        if h == "は":
            return "wa"
        if h == "へ":
            return "e"
        if h == "を":
            return "o"

    has_sokuon = len(h) > 1 and h[-1] in SOKUON
    core = h[:-1] if has_sokuon else h

    # Count trailing prolonged vowel marks (ー)
    choon_count = 0
    while core.endswith(CHOON) and len(core) > 1:
        core = core[:-1]
        choon_count += 1

    base = _HEPBURN_2.get(core) or _HEPBURN_1.get(core)
    if base is None:
        # Multi-char fallback (e.g. unexpected sequence)
        base = "".join(_HEPBURN_1.get(c, c) for c in core)

    if choon_count and base and base[-1] in "aeiou":
        base += base[-1] * choon_count

    if has_sokuon and next_mora:
        nh = kata_to_hira(next_mora).rstrip("っー")
        nb = _HEPBURN_2.get(nh) or _HEPBURN_1.get(nh, "")
        if nb:
            # Traditional Hepburn: っち -> tchi; otherwise double initial consonant
            gem = "t" if nb.startswith("ch") else (nb[0] if nb[0].isalpha() and nb[0] not in "aeiou" else "")
            base += gem
    elif h in SOKUON:
        return ""
    return base


def split_english_syllables(word: str) -> list[str]:
    """Heuristic English syllable splitter for Latin loanwords/phrases in JP lyrics."""
    if len(word) <= 3 or not any(c.isalpha() for c in word):
        return [word]
    vowels = set("aeiouyAEIOUY")
    # Find vowel clusters
    parts: list[str] = []
    start = 0
    i = 0
    n = len(word)
    while i < n:
        # Advance to vowel
        while i < n and word[i] not in vowels:
            i += 1
        if i >= n:
            break
        # Consume vowel cluster
        while i < n and word[i] in vowels:
            i += 1
        # Look ahead for next vowel
        j = i
        while j < n and word[j] not in vowels:
            j += 1
        if j >= n:
            # Silent trailing 'e' stays with preceding syllable
            parts.append(word[start:n])
            start = n
            break
        # Check if trailing part is just silent 'e' at word end
        if j == n - 1 and word[j].lower() == "e" and (j - i) <= 2:
            parts.append(word[start:n])
            start = n
            break
        # Split consonant cluster between vowels (keep 1 consonant with next syllable)
        cons = j - i
        cut = i + max(0, cons - 1) if cons >= 2 else i
        if cut > start:
            parts.append(word[start:cut])
            start = cut
        i = cut
    if start < n:
        if parts:
            parts[-1] += word[start:]
        else:
            parts.append(word[start:])
    return [p for p in parts if p] or [word]


def strip_common_kana_affixes(surface: str, reading_hira: str) -> list[tuple[str, str | None]]:
    """Split mixed kanji+okurigana token (e.g. 見たいんだ / みたいんだ) into
    [(見, み), (たいんだ, None)] so furigana hovers only over the kanji portion."""
    if not has_kanji(surface):
        return [(surface, None)]

    surf_hira = kata_to_hira(surface)
    # Strip matching kana prefix
    pre_len = 0
    while (
        pre_len < len(surface)
        and pre_len < len(reading_hira)
        and not is_kanji(surface[pre_len])
        and surf_hira[pre_len] == reading_hira[pre_len]
    ):
        pre_len += 1

    # Strip matching kana suffix
    suf_len = 0
    while (
        suf_len < len(surface) - pre_len
        and suf_len < len(reading_hira) - pre_len
        and not is_kanji(surface[len(surface) - 1 - suf_len])
        and surf_hira[len(surface) - 1 - suf_len] == reading_hira[len(reading_hira) - 1 - suf_len]
    ):
        suf_len += 1

    out: list[tuple[str, str | None]] = []
    if pre_len:
        out.append((surface[:pre_len], None))
    mid_s = surface[pre_len : len(surface) - suf_len if suf_len else len(surface)]
    mid_r = reading_hira[pre_len : len(reading_hira) - suf_len if suf_len else len(reading_hira)]
    if mid_s:
        out.append((mid_s, mid_r if mid_r else None))
    if suf_len:
        out.append((surface[len(surface) - suf_len :], None))
    return out


# ---------------------------------------------------------------------------
# Morphological analyzer wrapper (fugashi -> pykakasi fallback)
# ---------------------------------------------------------------------------

class _JapaneseAnalyzer:
    def __init__(self) -> None:
        self._tagger = None
        self._kakasi = None
        try:
            import fugashi  # type: ignore

            self._tagger = fugashi.Tagger()
        except Exception:
            try:
                import pykakasi  # type: ignore

                self._kakasi = pykakasi.kakasi()
            except Exception:
                pass

    def tokenize(self, text: str) -> list[dict[str, Any]]:
        """Return list of {surface, reading, is_particle} tokens for Japanese text."""
        if self._tagger is not None:
            tokens = []
            for w in self._tagger(text):
                surf = w.surface
                pos1 = getattr(w.feature, "pos1", "") or ""
                # UniDic kana / pron fields are katakana
                pron = getattr(w.feature, "kana", None) or getattr(w.feature, "pron", None) or surf
                if pron == "*" or not pron:
                    pron = surf
                is_particle = pos1 == "助詞" and surf in ("は", "へ", "を")
                tokens.append({
                    "surface": surf,
                    "reading": kata_to_hira(pron),
                    "is_particle": is_particle,
                    "pos1": pos1,
                })
            return tokens

        if self._kakasi is not None:
            tokens = []
            for item in self._kakasi.convert(text):
                surf = item["orig"]
                hira = item["hira"]
                tokens.append({
                    "surface": surf,
                    "reading": hira,
                    "is_particle": surf in ("は", "へ", "を") and len(surf) == 1,
                })
            return tokens

        # Pure-Python fallback (no kanji readings beyond explicit ateji)
        return [{"surface": text, "reading": kata_to_hira(text), "is_particle": False}]


_ANALYZER: _JapaneseAnalyzer | None = None


def get_analyzer() -> _JapaneseAnalyzer:
    global _ANALYZER
    if _ANALYZER is None:
        _ANALYZER = _JapaneseAnalyzer()
    return _ANALYZER


# ---------------------------------------------------------------------------
# Explicit ateji parsing + run construction
# ---------------------------------------------------------------------------

# Matches `{{Ruby|夢|ドリーム}}`, `{{Ruby Text|夢|ドリーム}}`, `{{Furigana|夢|ドリーム}}`, or `<ruby>夢<rt>ドリーム</rt></ruby>`
_WIKI_RUBY_RE = re.compile(r"\{\{\s*(?:[Rr]uby(?:\s+[Tt]ext)?|[Ff]urigana)\s*\|\s*([^|}]+?)\s*\|\s*([^|}]+?)\s*(?:\|[^}]*)?\}\}")
_HTML_RUBY_RE = re.compile(r"<ruby>\s*([^<]+?)\s*(?:<rp>[^<]*</rp>)?\s*<rt>\s*([^<]+?)\s*</rt>\s*(?:<rp>[^<]*</rp>)?\s*</ruby>", re.I)
# Matches kanji span followed directly by parenthesized kana ateji, e.g. `夢(ドリーム)` or `生命(いのち)`
_PAREN_ATEJI_RE = re.compile(
    r"([\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff々〆ヶ]+)\s*[（(]([\u3041-\u309f\u30a1-\u30ffー]+)[)）]"
)


def parse_explicit_ateji(line: str) -> list[tuple[str, str | None]]:
    """Split a raw lyric line into alternating plain text segments and explicit (kanji, reading) pairs."""
    # Normalize wiki {{Ruby|base|rt}} and HTML <ruby> to an internal sentinel
    sentinels: list[tuple[str, str]] = []

    def stash(m: re.Match[str]) -> str:
        idx = len(sentinels)
        sentinels.append((m.group(1).strip(), m.group(2).strip()))
        return f"\x00RUBY{idx}\x00"

    s = _WIKI_RUBY_RE.sub(stash, line)
    s = _HTML_RUBY_RE.sub(stash, s)
    s = _PAREN_ATEJI_RE.sub(stash, s)

    out: list[tuple[str, str | None]] = []
    pos = 0
    for m in re.finditer(r"\x00RUBY(\d+)\x00", s):
        if m.start() > pos:
            out.append((s[pos : m.start()], None))
        base, reading = sentinels[int(m.group(1))]
        out.append((base, reading))
        pos = m.end()
    if pos < len(s):
        out.append((s[pos:], None))
    return out


def _strip_edge_punct(s: str) -> tuple[str, str, str]:
    """Return (pre, core, post) separating inert leading/trailing punctuation and whitespace."""
    i = 0
    while i < len(s) and s[i] in LEAD_PUNCT:
        i += 1
    j = len(s)
    while j > i and s[j - 1] in TRAIL_PUNCT:
        j -= 1
    return s[:i], s[i:j], s[j:]


def _is_latin_word(s: str) -> bool:
    return any("A" <= c <= "Z" or "a" <= c <= "z" for c in s) and not has_kanji(s) and not any(is_kana(c) for c in s)


def line_to_runs(ja_line: str, ref_romaji: str | None = None) -> list[dict[str, Any]]:
    """Convert a Japanese lyric line (with optional ateji hints) into structured KaraokeRun dicts.

    Separates inert leading/trailing punctuation (`pre`/`post`) from timed surface runs (`k`),
    with mora-level readings (`m: [{y?, r}]`) ready for timing attachment.
    """
    analyzer = get_analyzer()
    segments = parse_explicit_ateji(ja_line)

    raw_items: list[dict[str, Any]] = []
    for text, forced_reading in segments:
        if forced_reading is not None:
            raw_items.append({
                "surface": text,
                "reading": forced_reading,
                "explicit": True,
                "is_particle": False,
            })
            continue
        # Split on whitespace / ASCII runs cleanly so English words stay intact
        for chunk in re.findall(r"[A-Za-z0-9'’\-]+|\s+|[^\sA-Za-z0-9'’\-]+", text):
            if chunk.isspace():
                raw_items.append({"punct": chunk})
            elif _is_latin_word(chunk):
                raw_items.append({"latin": chunk})
            else:
                for tok in analyzer.tokenize(chunk):
                    surf = tok["surface"]
                    pre, core, post = _strip_edge_punct(surf)
                    if not core:
                        raw_items.append({"punct": surf})
                        continue
                    if pre:
                        raw_items.append({"punct": pre})
                    if _is_latin_word(core):
                        raw_items.append({"latin": core})
                    elif has_kanji(core):
                        parts = strip_common_kana_affixes(core, tok["reading"])
                        for pi, (part_s, part_r) in enumerate(parts):
                            raw_items.append({
                                "surface": part_s,
                                "reading": part_r,
                                "explicit": False,
                                "is_particle": False,
                                "pos1": tok.get("pos1", "") if pi == 0 else "接尾辞",
                                "word_start": pi == 0,
                            })
                    else:
                        raw_items.append({
                            "surface": core,
                            "reading": None,
                            "explicit": False,
                            "is_particle": tok["is_particle"],
                            "pos1": tok.get("pos1", ""),
                            "word_start": True,
                        })
                    if post:
                        raw_items.append({"punct": post})

    # Convert raw items into runs, attaching inert punctuation to adjacent runs' pre/post
    runs: list[dict[str, Any]] = []
    pending_pre = ""

    def emit_run(run: dict[str, Any]) -> None:
        nonlocal pending_pre
        if pending_pre:
            run["pre"] = pending_pre + run.get("pre", "")
            pending_pre = ""
        runs.append(run)

    for idx, item in enumerate(raw_items):
        if "punct" in item:
            p = item["punct"]
            # Spaces & closing punctuation attach to the previous run's `post`; opening quotes attach to next `pre`
            if runs and all(c in TRAIL_PUNCT and c not in "「『（([【〈《“‘" for c in p):
                runs[-1]["post"] = runs[-1].get("post", "") + p
            else:
                pending_pre += p
            continue

        if "latin" in item:
            word = item["latin"]
            syls = split_english_syllables(word)
            emit_run({
                "k": word,
                "m": [{"r": syl} for syl in syls],
            })
            continue

        surf = item["surface"]
        reading = item["reading"]
        is_particle = item["is_particle"]
        kana_src = reading if reading is not None else surf
        morae = split_kana_morae(kana_src)
        if not morae:
            pending_pre += surf
            continue

        # Look ahead for gemination if this run ends in っ
        next_first_mora: str | None = None
        for nxt in raw_items[idx + 1 :]:
            if "punct" in nxt:
                continue
            if "surface" in nxt:
                nsrc = nxt["reading"] or nxt["surface"]
                nm = split_kana_morae(nsrc)
                next_first_mora = nm[0] if nm else None
            break

        m_list: list[dict[str, Any]] = []
        show_ruby = (has_kanji(surf) or item.get("explicit")) and reading is not None
        for mi, mo in enumerate(morae):
            nxt_mo = morae[mi + 1] if mi + 1 < len(morae) else next_first_mora
            rom = mora_to_romaji(mo, nxt_mo, is_particle=is_particle and len(morae) == 1)
            entry: dict[str, Any] = {"r": rom}
            if show_ruby:
                entry["y"] = mo
            m_list.append(entry)

        # Add clean romaji word spacing metadata (stripped before JSON serialization)
        run_obj: dict[str, Any] = {"k": surf, "m": m_list}
        run_obj["_pos1"] = item.get("pos1", "")
        run_obj["_word_start"] = bool(item.get("word_start", item.get("explicit", False)))
        emit_run(run_obj)

    if pending_pre and runs:
        runs[-1]["post"] = runs[-1].get("post", "") + pending_pre
    elif pending_pre:
        runs.append({"k": pending_pre})

    # Insert clean word-level romaji spaces when ref_romaji provides spacing or via MeCab word boundaries
    _annotate_romaji_spaces(runs, ref_romaji)
    for r in runs:
        r.pop("_pos1", None)
        r.pop("_word_start", None)
    return runs


def _norm_ascii(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFKD", s).lower())


_BOUNDARY_POS = {"名詞", "代名詞", "動詞", "形容詞", "形状詞", "副詞", "連体詞", "接続詞", "感動詞", "助詞"}
_ATTACH_NEXT_POS = {"助動詞", "接尾辞"}


def _annotate_romaji_spaces(runs: list[dict[str, Any]], ref_romaji: str | None) -> None:
    """Ensure Romaji rendering has natural word spacing (from ref_romaji if provided, else MeCab POS)."""
    if not runs:
        return
    if ref_romaji:
        ref_words = [w for w in re.split(r"\s+", ref_romaji.strip()) if w]
        word_ends: set[int] = set()
        acc = 0
        for w in ref_words[:-1]:
            w_norm = _norm_ascii(w)
            if w_norm:
                acc += len(w_norm)
                word_ends.add(acc)
        cur = 0
        matched = 0
        for run in runs[:-1]:
            ms = run.get("m") or []
            for m in ms:
                cur += len(_norm_ascii(m.get("r", "")))
            if cur in word_ends and not (run.get("post") or "").strip() == "" or False:
                pass
            if cur in word_ends and not any(ch.isspace() for ch in (run.get("post") or "")):
                run["rSpace"] = True
                matched += 1
        if matched > 0:
            return

    # POS-aware Japanese romaji word spacing fallback
    for i, run in enumerate(runs[:-1]):
        post = run.get("post") or ""
        if any(ch.isspace() for ch in post):
            continue
        nxt = runs[i + 1]
        k = run.get("k", "")
        nk = nxt.get("k", "")
        pos = run.get("_pos1", "")
        npos = nxt.get("_pos1", "")
        if _is_latin_word(k) or _is_latin_word(nk):
            run["rSpace"] = True
        elif nk in ("じゃ", "じゃあ", "でも"):
            # `騎士じゃ` -> `kishi ja`
            run["rSpace"] = True
        elif k in ("じゃ", "じゃあ") and nk not in ("ない", "なく", "なきゃ"):
            run["rSpace"] = True
        elif pos == "助詞" and npos != "助詞":
            run["rSpace"] = True
        elif nxt.get("_word_start") and npos in _BOUNDARY_POS and npos not in _ATTACH_NEXT_POS and pos != "接頭辞":
            # Keep conjunctive て/で/ば/ながら/つつ glued to verbs, adjectives, and auxiliaries (e.g. nakute, shite)
            if not (pos in ("動詞", "形容詞", "助動詞") and npos == "助詞" and nk in ("て", "で", "ば", "ながら", "つつ", "って")):
                run["rSpace"] = True


# ---------------------------------------------------------------------------
# Love Live! Wiki (love-live.fandom.com) MediaWiki API fetching & parsing
# ---------------------------------------------------------------------------

def _http_get_json(url: str) -> Any:
    headers = {"User-Agent": "hasu-web-reader-karaoke/1.0 (personal archive tool)"}
    try:
        import requests  # type: ignore

        r = requests.get(url, headers=headers, timeout=20)
        r.raise_for_status()
        return r.json()
    except ImportError:
        req = Request(url, headers=headers)
        with urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))


def fetch_wiki_wikitext(title_candidates: list[str]) -> tuple[str, str]:
    """Fetch raw wikitext from love-live.fandom.com via MediaWiki API. Returns (resolved_title, wikitext)."""
    for candidate in title_candidates:
        if not candidate:
            continue
        url = f"{WIKI_API}?action=parse&page={quote(candidate)}&prop=wikitext&redirects=1&format=json"
        data = _http_get_json(url)
        if "parse" in data and "wikitext" in data["parse"]:
            return data["parse"]["title"], data["parse"]["wikitext"]["*"]

    # Fallback: opensearch with first candidate
    for candidate in title_candidates:
        if not candidate:
            continue
        url = f"{WIKI_API}?action=opensearch&search={quote(candidate)}&limit=5&format=json"
        res = _http_get_json(url)
        titles = res[1] if isinstance(res, list) and len(res) > 1 else []
        for t in titles:
            p_url = f"{WIKI_API}?action=parse&page={quote(t)}&prop=wikitext&redirects=1&format=json"
            data = _http_get_json(p_url)
            if "parse" in data and "wikitext" in data["parse"]:
                wt = data["parse"]["wikitext"]["*"]
                if "Kanji" in wt or "Romaji" in wt or "Lyrics" in wt:
                    return data["parse"]["title"], wt

    raise RuntimeError(f"Could not find Love Live! Wiki page for {title_candidates}")


def _clean_wikitext_line(raw: str) -> str:
    """Strip MediaWiki/HTML styling tags from one lyrics line while preserving ruby & ateji."""
    s = html.unescape(raw)
    # Remove HTML comments
    s = re.sub(r"<!--.*?-->", "", s)
    # Remove <ref>...</ref>
    s = re.sub(r"<ref[^>]*>.*?</ref>", "", s, flags=re.I)
    s = re.sub(r"<ref[^/>]*/\s*>", "", s, flags=re.I)
    # Unwrap color templates like {{Color|#ff0000|text}} or {{c|...|text}}
    for _ in range(4):
        ns = re.sub(r"\{\{\s*(?:[Cc]olor|[Cc]|textcolor)\s*\|[^|}]+\|([^{}]+)\}\}", r"\1", s)
        if ns == s:
            break
        s = ns
    # Unwrap wiki links [[Page|Display]] -> Display, [[Word]] -> Word
    s = re.sub(r"\[\[[^|\]]+\|([^\]]+)\]\]", r"\1", s)
    s = re.sub(r"\[\[([^\]]+)\]\]", r"\1", s)
    # Preserve <ruby>...</ruby> temporarily while stripping other HTML tags
    rubies: list[str] = []

    def _keep_ruby(m: re.Match[str]) -> str:
        rubies.append(m.group(0))
        return f"\x01R{len(rubies) - 1}\x01"

    s = _HTML_RUBY_RE.sub(_keep_ruby, s)
    # Convert <br> to newline (caller may split)
    s = re.sub(r"<br\s*/?>", "\n", s, flags=re.I)
    # Strip remaining HTML tags (<span ...>, </span>, <font>, <b>, <i>, <small>, etc.)
    s = re.sub(r"</?[a-zA-Z][^>]*>", "", s)
    # Restore <ruby>
    for idx, r_html in enumerate(rubies):
        s = s.replace(f"\x01R{idx}\x01", r_html)
    # Strip wiki bold/italic quotes
    s = s.replace("'''", "").replace("''", "")
    # Common Japanese lyric symbols ○ (maru) and × (batsu)
    s = s.replace("○", "{{Ruby|○|マル}}").replace("◯", "{{Ruby|◯|マル}}").replace("×", "{{Ruby|×|バツ}}")
    # Drop leading list markers
    s = re.sub(r"^\s*[:*#]+\s*", "", s)
    # Normalize spaces
    s = re.sub(r"[ \t]+", " ", s).strip()
    return s


def _extract_lines_from_block(block: str) -> list[str]:
    """Extract non-empty lyric lines from a wiki lyrics block (table or <tabber> tab)."""
    # Strip outer wiki table markup if present ({| ... |})
    cleaned_block = re.sub(r"\{\|[^\n]*", "", block)
    cleaned_block = cleaned_block.replace("|}", "")
    # Split on table row separators |- or <br> or raw newlines
    lines: list[str] = []
    for raw_line in cleaned_block.splitlines():
        st = raw_line.strip()
        if not st or st.startswith("|-") or st.startswith("!"):
            continue
        # Strip leading table cell marker `| style="..." | text` or `| text`
        if st.startswith("|"):
            st = st[1:].strip()
            if "|" in st and not st.startswith("{{"):
                st = st.split("|", 1)[1].strip()
        for sub in _clean_wikitext_line(st).splitlines():
            sub = sub.strip()
            if not sub:
                continue
            # Skip table headers / color-coding legends / notes
            if sub.lower() in ("kanji", "romaji", "english", "japanese", "lyrics", "color coding"):
                continue
            if re.fullmatch(r"[-=—–_]+", sub):
                continue
            lines.append(sub)
    return lines


def parse_love_live_wiki_lyrics(wikitext: str) -> tuple[list[str], list[str]]:
    """Parse (kanji_lines, romaji_lines) from a Love Live! Wiki song page's wikitext.

    Supports both `<tabber>` tabs (`Kanji=... |-| Romaji=...`) and side-by-side Lyrics tables.
    """
    # Narrow to == Lyrics == section if present
    m_sec = re.search(r"==\s*Lyrics\s*==(.*?)(?:\n==[^=]|\Z)", wikitext, flags=re.S | re.I)
    section = m_sec.group(1) if m_sec else wikitext

    # 1. Try <tabber> blocks (standard Love Live! Wiki format; prefer the longest Full tabber over Game Size)
    kanji_lines: list[str] = []
    romaji_lines: list[str] = []

    def _norm_tab_name(n: str) -> str:
        ascii_only = "".join(c for c in unicodedata.normalize("NFKD", n) if not unicodedata.combining(c))
        return ascii_only.strip().lower()

    for m_tab in re.finditer(r"<tabber>(.*?)</tabber>", section, flags=re.S | re.I):
        body = m_tab.group(1)
        tabs = re.split(r"\n?\|-\|\n?", body)
        tk: list[str] = []
        tr: list[str] = []
        for tab in tabs:
            if "=" not in tab:
                continue
            name, content = tab.split("=", 1)
            lname = _norm_tab_name(name)
            if lname in ("kanji", "japanese", "jp") and not tk:
                tk = _extract_lines_from_block(content)
            elif lname == "romaji" and not tr:
                tr = _extract_lines_from_block(content)
        if len(tk) > len(kanji_lines):
            kanji_lines = tk
            romaji_lines = tr

    # 2. Fallback: look for Lyrics table columns `| Kanji || Romaji || English` or `=== Kanji ===`
    if not kanji_lines:
        m_k = re.search(r"===\s*(?:Kanji|Japanese)\s*===(.*?)(?:\n===|\Z)", section, flags=re.S | re.I)
        if m_k:
            kanji_lines = _extract_lines_from_block(m_k.group(1))
    if not romaji_lines:
        m_r = re.search(r"===\s*Romaji\s*===(.*?)(?:\n===|\Z)", section, flags=re.S | re.I)
        if m_r:
            romaji_lines = _extract_lines_from_block(m_r.group(1))

    # 3. Fallback: 2- or 3-column wikitable inside == Lyrics == where columns are Kanji | Romaji [| English]
    if not kanji_lines:
        for m_tbl in re.finditer(r"\{\|(.*?)\|\}", section, flags=re.S):
            tbl = m_tbl.group(1)
            if "Kanji" not in tbl and "Romaji" not in tbl:
                continue
            rows = re.split(r"\n\|-[^\n]*\n", tbl)
            col_k, col_r = -1, -1
            for row in rows:
                headers = [h.strip().lower() for h in re.split(r"\n!|\|\|", row) if h.strip()]
                if col_k < 0 and any("kanji" in h or "japanese" in h for h in headers):
                    for idx, h in enumerate(headers):
                        if "kanji" in h or "japanese" in h:
                            col_k = idx
                        elif "romaji" in h:
                            col_r = idx
                    continue
                if col_k >= 0:
                    cells = re.split(r"\|\||\n\|", row.lstrip("|\n"))
                    if col_k < len(cells):
                        kanji_lines.extend(_extract_lines_from_block(cells[col_k]))
                    if 0 <= col_r < len(cells):
                        romaji_lines.extend(_extract_lines_from_block(cells[col_r]))
            if kanji_lines:
                break

    return kanji_lines, romaji_lines


def build_song_lyrics(
    song_id: int,
    title_ja: str,
    title_en: str,
    kanji_lines: list[str],
    romaji_lines: list[str] | None = None,
    source_url: str = "",
) -> dict[str, Any]:
    """Build the canonical data_cache/lyrics/<songId>.json payload."""
    rom_list = romaji_lines or []
    use_pair = len(rom_list) == len(kanji_lines)
    out_lines: list[dict[str, Any]] = []
    for i, ja in enumerate(kanji_lines):
        ref_r = rom_list[i] if use_pair else None
        runs = line_to_runs(ja, ref_romaji=ref_r)
        entry: dict[str, Any] = {"ja": ja, "runs": runs}
        if ref_r:
            entry["refRomaji"] = ref_r
        out_lines.append(entry)
    return {
        "songId": song_id,
        "titleJa": title_ja,
        "titleEn": title_en,
        "sourceUrl": source_url,
        "lines": out_lines,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--song-id", type=int, help="Song ID (matches index.json timelines[].songId)")
    ap.add_argument("--title", help="English / wiki title to look up on Love Live! Wiki")
    ap.add_argument("--title-ja", help="Japanese title (defaults to --title)")
    ap.add_argument("--wiki-page", help="Explicit Love Live! Wiki page title override")
    ap.add_argument("--live", help="Fetch lyrics for song timelines in public/assets/live/<live>/index.json")
    ap.add_argument("--songs", type=int, nargs="*", help="Filter songIds when using --live")
    ap.add_argument("--from-file", type=Path, help="Build cache JSON from a local JSON {kanji: [...], romaji?: [...]}")
    ap.add_argument("--force", action="store_true", help="Overwrite existing cached JSON")
    ap.add_argument("--out-dir", type=Path, default=CACHE_DIR, help=f"Cache output directory (default: {CACHE_DIR})")
    args = ap.parse_args()
    if args.from_file and args.live:
        ap.error("--from-file is one song's lyrics: use it with --song-id, not --live")

    args.out_dir.mkdir(parents=True, exist_ok=True)
    targets: list[dict[str, Any]] = []

    if args.live:
        from karaoke_align import default_store  # a worktree reads the main checkout's store

        ix_path = default_store() / args.live / "index.json"
        if not ix_path.exists():
            sys.exit(f"Missing {ix_path}")
        ix = json.loads(ix_path.read_text(encoding="utf-8"))
        seen: set[int] = set()
        for tl in ix.get("timelines", []):
            if tl.get("kind") != "song" or not tl.get("songId"):
                continue
            sid = int(tl["songId"])
            if args.songs and sid not in args.songs:
                continue
            if sid in seen:
                continue
            seen.add(sid)
            targets.append({
                "songId": sid,
                "titleEn": tl.get("titleEn") or tl.get("label") or str(sid),
                "titleJa": tl.get("titleJa") or tl.get("titleEn") or str(sid),
            })
    elif args.song_id is not None:
        targets.append({
            "songId": args.song_id,
            "titleEn": args.title or str(args.song_id),
            "titleJa": args.title_ja or args.title or str(args.song_id),
        })
    else:
        ap.error("Specify --live <id> or --song-id <id>")

    for t in targets:
        sid = t["songId"]
        out_path = args.out_dir / f"{sid}.json"
        if out_path.exists() and not args.force:
            print(f"[skip] {sid} ({t['titleEn']}): already cached at {out_path}")
            continue

        if args.from_file:
            raw = json.loads(args.from_file.read_text(encoding="utf-8"))
            kanji_lines = raw["kanji"]
            romaji_lines = raw.get("romaji", [])
            source_url = raw.get("sourceUrl", str(args.from_file))
        else:
            # Strip version suffix like "(104th Ver.)" for wiki page lookup
            base_en = re.sub(r"\s*\([^)]*Ver\.?\)\s*$", "", t["titleEn"], flags=re.I).strip()
            candidates = [c for c in [args.wiki_page, base_en, t["titleEn"], t["titleJa"]] if c]
            page_title, wt = fetch_wiki_wikitext(candidates)
            kanji_lines, romaji_lines = parse_love_live_wiki_lyrics(wt)
            if not kanji_lines:
                sys.exit(f"Parsed 0 kanji lines from Love Live! Wiki page '{page_title}'")
            source_url = WIKI_PAGE_BASE + quote(page_title.replace(" ", "_"))

        doc = build_song_lyrics(
            song_id=sid,
            title_ja=t["titleJa"],
            title_en=t["titleEn"],
            kanji_lines=kanji_lines,
            romaji_lines=romaji_lines,
            source_url=source_url,
        )
        out_path.write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"[ok]   {sid} ({t['titleEn']}): {len(doc['lines'])} lines -> {out_path}")


if __name__ == "__main__":
    main()
