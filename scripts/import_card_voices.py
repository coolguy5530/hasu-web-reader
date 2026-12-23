#!/usr/bin/env python3
"""Import Japanese voice-line transcriptions for every card voice cue (#156, docs/card-viewer.md).

Sources:
- irodori-drop.com (ブログ「いろどり」 per-member カード・ボイス一覧): 549/549 cards, 4,212/4,216 cues.
- wikiwiki.jp/llll_wiki (演出・ボイス): fills 2 cues missing on irodori-drop (1021502 & 1031502 training_0001).
- Local audio verification: fills 2 unused duet cues on 1021506 (spappeal_0101 / spduet_0101), and uses
  Whisper transcripts of the short gacha_0001 / spappeal_0101 clips solely to find the exact split boundary
  inside irodori-drop's combined 入手時 and multi-line クロスボイス entries (keeping 100% of the human text).

Output:
  data_cache/card_voices_ja.json:
    {
      "_source": "...",
      "cards": {
        "<series>": {
          "<cue>": "<Japanese transcription>",
          ...
        }
      }
    }

Usage:
  uv run python -I scripts/import_card_voices.py \\
    --irodori .inspect-tmp/card-voices-cache/irodori \\
    --splits  .inspect-tmp/card-voices-cache/whisper_splits.json
"""

from __future__ import annotations

import argparse
import collections
import difflib
import html
import json
import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CARDS_JSON = ROOT / "public" / "data" / "cards.json"
CARDS_DIR = ROOT / "public" / "data" / "cards"
OUT = ROOT / "data_cache" / "card_voices_ja.json"

MEMBER_MAP: dict[str, list[int] | None] = {
    "kaho": [1031], "sayaka": [1032], "rurino": [1033],
    "kozue": [1021], "tsuzuri": [1022], "megumi": [1023],
    "ginko": [1041], "kosuzu": [1042], "hime": [1043],
    "izumi": [1051], "ceras": [1052], "special": None,
}

# 4 cues missing on irodori-drop.com:
# - 1021502 & 1031502 training_0001: from wikiwiki.jp/llll_wiki
# - 1021506 spappeal_0101 & spduet_0101: from the card's voice bank (Kozue & Tsuzuri, cardduetvoice.tsv)
MANUAL_CUES: dict[tuple[str, str], str] = {
    (
        "1021502",
        "training_0001",
    ): "運命だったのかもしれないわね。どうしてかしら、花帆さんを見たとき、思ったの。私はきっと、この子と一緒にスクールアイドルをやっていくんだって。まだまだ長い道のり。これから先も何が起きるかわからないけれど、それでも、私は花帆さんを選んだ。蓮ノ空女学院に、進学すると決めたときのようにね。その選択を絶対に、後悔なんてしないわ。",
    (
        "1031502",
        "training_0001",
    ): "ふぇ～……。まさか、学校の周りになんにもないなんて、思わなかったよぉ～……。でも、あたしね、この蓮ノ空で、新しい目標を見つけたんだ！それはね？……えへっ、スクールアイドル！新しいことを始めるのは、まだちょっと怖いけど、勇気を出して、飛び込んでみるね！だって、ちゃんと自分の力で花咲くって、決めたんだもん！",
    ("1021506", "spappeal_0101"): "(梢) やっぱりすごいわ、綴理。",
    ("1021506", "spduet_0101"): "(綴理) こずだって輝いてる。",
}


def norm_title(s: str) -> str:
    s = unicodedata.normalize("NFKC", html.unescape(s))
    s = re.sub(r"\s+", "", s).lower()
    for a, b in [("’", "'"), ("‘", "'"), ("”", '"'), ("“", '"'), ("～", "~"), ("−", "-"), ("‐", "-"), ("✩", "☆"), ("★", "☆")]:
        s = s.replace(a, b)
    return s


def clean_html_text(raw: str) -> str:
    raw = re.sub(r"<br\s*/?>", "\n", raw)
    raw = re.sub(r"<[^>]+>", "", raw)
    raw = html.unescape(raw)
    lines = [l.strip() for l in raw.splitlines()]
    return "\n".join(l for l in lines if l).strip()


def is_real(t: str) -> bool:
    if not t:
        return False
    s = re.sub(r"[\s\-–—―・なし無し調査中未所持※]+", "", t)
    return len(s) > 0


def gid_rarity(gid: str) -> str | None:
    m = re.search(r"(mUR|mSR|mBR|mR|UR|SR|LR|DR|BR|R)\d+", gid)
    return m[1] if m else None


def norm_ja_match(s: str) -> str:
    """Normalize Japanese for fuzzy alignment between human text and Whisper transcript."""
    # Remove speaker prefixes like (梢) / （花帆）
    s = re.sub(r"[（(][^）)\n]{1,16}[）)]\s*", "", s)
    # Katakana -> Hiragana so Whisper's kana choices match human text
    out = []
    for ch in unicodedata.normalize("NFKC", s):
        o = ord(ch)
        if 0x30A1 <= o <= 0x30F6:
            out.append(chr(o - 0x60))
        elif re.match(r"[\u3040-\u309f\u4e00-\u9fffa-zA-Z0-9]", ch):
            out.append(ch.lower())
    return "".join(out)


# Exact gacha_0001 prefix overrides for 3 edge cases where English/katakana or screaming caused Whisper mismatch
MANUAL_GACHA1_END: dict[str, str] = {
    "1041405": "Pa-pa-га, ра-га-ра-га, ра-га-га",
    "1041511": "Bloom the LoveLive!",
    "1021702": "聞いてください！「Reflection in the mirror」！",
    "1043404": "あ゙~~~~‥‥いや~~~すずむね~~~吟子ちゃ~~ん~~。",
}


def split_gacha(full_text: str, whisper_g1: str | None, dur1: float, dur2: float, sid: str = "") -> tuple[str, str]:
    """Split irodori-drop's combined 入手時 text into (gacha_0001, gacha_0002) at the exact boundary."""
    text = full_text.strip()
    if not text:
        return ("", "")
    # Strip any "(ボイス未実装) 入手時テキスト:" prefix if present
    text = re.sub(r"^\(ボイス未実装\)\s*入手時テキスト[:：]?\s*", "", text).strip()

    if sid in MANUAL_GACHA1_END and text.startswith(MANUAL_GACHA1_END[sid]):
        p = len(MANUAL_GACHA1_END[sid])
        return (text[:p].strip(), text[p:].strip())

    # Candidate split points: right after sentence punctuation, ellipsis runs, line breaks, or double spaces
    cands: set[int] = set()
    for m in re.finditer(r"(?:[。！？!?♪☆♡]+|[…‥]{2,}|[」』）)])+\s*", text):
        pos = m.end()
        if 0 < pos < len(text):
            # Don't split before a closing quote/paren or punctuation
            if text[pos] not in "。！？!?」』）)♪☆♡…‥、,":
                cands.add(pos)
    for m in re.finditer(r"(?:\n+|\s{2,})", text):
        pos = m.end()
        if 0 < pos < len(text):
            cands.add(pos)

    if not cands:
        return (text, "")

    target_ratio = dur1 / max(dur1 + dur2, 0.1)
    w_norm = norm_ja_match(whisper_g1 or "")

    best_pos = None
    best_score = -1e9
    for pos in sorted(cands):
        prefix = text[:pos].strip()
        rest = text[pos:].strip()
        if not prefix or not rest:
            continue
        p_norm = norm_ja_match(prefix)
        ratio = len(p_norm) / max(len(norm_ja_match(text)), 1)
        # Length prior from actual audio duration ratio
        len_pen = abs(ratio - target_ratio)
        if w_norm:
            sim = difflib.SequenceMatcher(None, p_norm, w_norm, autojunk=False).ratio()
            # Bonus if tail of prefix matches tail of Whisper transcript
            tail_sim = difflib.SequenceMatcher(None, p_norm[-6:], w_norm[-6:], autojunk=False).ratio()
            score = sim + 0.25 * tail_sim - 0.35 * len_pen
        else:
            score = -len_pen
        if score > best_score:
            best_score = score
            best_pos = pos

    if best_pos is None:
        return (text, "")
    return (text[:best_pos].strip(), text[best_pos:].strip())


def split_duet(full_text: str, whisper_sp1: str | None) -> tuple[str, str]:
    """Split irodori-drop's クロスボイス lines into (spappeal_0101, spduet_0101)."""
    lines = [l.strip() for l in full_text.splitlines() if l.strip()]
    if len(lines) <= 1:
        return (full_text.strip(), "")
    if len(lines) == 2:
        return (lines[0], lines[1])
    # 3+ lines: pick split k (1..len-1) whose prefix best matches Whisper's spappeal_0101
    w_norm = norm_ja_match(whisper_sp1 or "")
    if not w_norm:
        return (lines[0], "\n".join(lines[1:]))
    best_k, best_score = 1, -1.0
    for k in range(1, len(lines)):
        p_norm = norm_ja_match("\n".join(lines[:k]))
        sim = difflib.SequenceMatcher(None, p_norm, w_norm, autojunk=False).ratio()
        if sim > best_score:
            best_score = sim
            best_k = k
    return ("\n".join(lines[:best_k]), "\n".join(lines[best_k:]))


def parse_irodori(iro_dir: Path) -> list[dict]:
    parsed = []
    for mfile in sorted(iro_dir.glob("*.html")):
        member = mfile.stem
        if member not in MEMBER_MAP:
            continue
        s = mfile.read_text(encoding="utf-8")
        groups: collections.OrderedDict[str, dict] = collections.OrderedDict()
        for m in re.finditer(
            r'<tr\s+class="(clickable-row|hidden-row)"[^>]*data-group-id="([^"]+)"[^>]*>(.*?)</tr>',
            s,
            re.S,
        ):
            kind, gid, body = m[1], m[2], m[3]
            ngid = gid if gid.startswith("group") else "group" + gid
            g = groups.setdefault(ngid, {"member": member, "gid": ngid, "title": "", "voices": {}})
            if kind == "clickable-row":
                td = re.search(r"<td[^>]*>(.*?)</td>", body, re.S)
                if td:
                    t = re.sub(r"<button[^>]*>.*?</button>", "", td[1], flags=re.S)
                    t = clean_html_text(t).replace("\n", "")
                    t = re.sub(r"[（(][^）)]*[）)]$", "", t).strip()
                    g["title"] = t
            else:
                for div in re.findall(r'<div class="hidden-row-content"[^>]*>(.*?)</div>', body, re.S):
                    lm = re.match(r"\s*❁\s*(.*?)\s*❁\s*(?:<br\s*/?>)?\s*(.*)", div, re.S)
                    if lm:
                        lbl, txt = clean_html_text(lm[1]), clean_html_text(lm[2])
                        if is_real(txt):
                            g["voices"][lbl] = txt
                        else:
                            g["voices"].setdefault(lbl, txt)
        parsed.extend(groups.values())
    return parsed


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--irodori", type=Path, required=True, help="directory of downloaded irodori-drop member HTML files")
    ap.add_argument("--splits", type=Path, help="whisper_splits.json for gacha_0001 and spappeal_0101 split alignment")
    args = ap.parse_args()

    cards = json.loads(CARDS_JSON.read_text(encoding="utf-8"))["cards"]
    splits: dict[str, str] = json.loads(args.splits.read_text(encoding="utf-8")) if args.splits and args.splits.exists() else {}

    parsed = parse_irodori(args.irodori)
    by_key: dict[tuple[tuple[int, ...], str], list[tuple[str, str, str]]] = collections.defaultdict(list)
    for sid, c in cards.items():
        by_key[(tuple(c["m"]), norm_title(c["name"]))].append((sid, c["r"], c["name"]))

    matched: dict[str, dict] = {}
    for g in parsed:
        if not g["title"]:
            continue
        nt = norm_title(g["title"])
        r_hint = gid_rarity(g["gid"])
        mids = MEMBER_MAP[g["member"]]
        if mids:
            cands = by_key.get((tuple(mids), nt), [])
        else:
            cands = [x for (_, cn), lst in by_key.items() if cn == nt for x in lst]
        if len(cands) > 1 and r_hint:
            f = [x for x in cands if x[1] == r_hint or x[1].lstrip("m") == r_hint]
            if f:
                cands = f
        if cands:
            picked = next((x for x in cands if x[0] not in matched), cands[0])
            matched[picked[0]] = g

    out_cards: dict[str, dict[str, str]] = {}
    missing: list[tuple[str, str]] = []
    low_conf: list[tuple[float, str, str, str]] = []
    total_cues = 0

    for sid in sorted(cards):
        det = json.loads((CARDS_DIR / f"{sid}.json").read_text(encoding="utf-8"))
        voices = det.get("voices")
        if not voices:
            continue
        vl = det.get("voiceLen", {})
        cues = [v[0] for v in voices]
        v = matched.get(sid, {}).get("voices", {})
        has_gacha = "gacha_0001" in cues or "gacha_0002" in cues
        has_tr = "training_0001" in cues

        g1_text, g2_text = "", ""
        if has_gacha and is_real(v.get("入手時", "")):
            g1_text, g2_text = split_gacha(
                v["入手時"],
                splits.get(f"{sid}:gacha_0001"),
                float(vl.get("gacha_0001", 4.0)),
                float(vl.get("gacha_0002", 16.0)),
                sid=sid,
            )
            if splits.get(f"{sid}:gacha_0001"):
                sim = difflib.SequenceMatcher(None, norm_ja_match(g1_text), norm_ja_match(splits[f"{sid}:gacha_0001"]), autojunk=False).ratio()
                if sim < 0.65:
                    low_conf.append((sim, sid, g1_text[:50], splits[f"{sid}:gacha_0001"][:50]))

        sp1_text, dup_text = "", ""
        if ("spappeal_0101" in cues or "spduet_0101" in cues) and is_real(v.get("スキル発動時(クロスボイス)", "")):
            sp1_text, dup_text = split_duet(
                v["スキル発動時(クロスボイス)"],
                splits.get(f"{sid}:spappeal_0101"),
            )

        card_out: dict[str, str] = {}
        for cue in cues:
            total_cues += 1
            if (sid, cue) in MANUAL_CUES:
                txt = MANUAL_CUES[(sid, cue)]
            elif cue == "gacha_0001":
                txt = g1_text
            elif cue == "gacha_0002":
                txt = g2_text
            elif cue == "livestart_0001":
                txt = v.get("ライブ開始時", "")
            elif cue == "skill_0001":
                txt = v.get("スキル発動時", "")
            elif cue == "spappeal_0001":
                txt = v.get("スペシャルアピール", "")
            elif cue == "spappeal_0101":
                txt = sp1_text
            elif cue == "spduet_0101":
                txt = dup_text
            elif cue == "training_0001":
                txt = v.get("入手時", "") if not has_gacha else (v.get("特訓1回目", "") or v.get("特訓時", "") or v.get("特訓", ""))
            elif cue == "message_0001":
                if not has_gacha:
                    txt = v.get("特訓時", "") or v.get("特訓2回目", "") or v.get("特訓", "")
                elif has_tr:
                    txt = v.get("特訓2回目", "")
                else:
                    txt = v.get("特訓2回目", "") or v.get("特訓時", "") or v.get("特訓", "")
            else:
                txt = ""

            # Clean "(ボイス未実装) 特訓時テキスト:" wrapper if present (graduation DRs)
            txt = re.sub(r"^\(ボイス未実装\)\s*(?:入手時|特訓時)テキスト[:：]?\s*", "", txt).strip()

            if is_real(txt):
                card_out[cue] = txt
            else:
                missing.append((sid, cue))
        if card_out:
            out_cards[sid] = card_out

    filled = sum(len(x) for x in out_cards.values())
    print(f"Cards matched: {len(out_cards)}/538, cues filled: {filled}/{total_cues}, missing: {len(missing)}")
    if missing:
        print("Missing:", missing[:20])
    if low_conf:
        print(f"Low-confidence gacha_0001 splits (<0.65 sim): {len(low_conf)}")
        for sim, sid, g1, w in sorted(low_conf)[:15]:
            print(f"  {sim:.2f} {sid} | IRO={g1} | WHISP={w}")

    out = {
        "_source": "Japanese card voice transcriptions from いろどり (https://irodori-drop.com/others/lovelive/hasunosora/linklikecard-portal/) and Link! Like! Love Live! Wiki* (https://wikiwiki.jp/llll_wiki/).",
        "cards": out_cards,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
