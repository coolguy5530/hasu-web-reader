#!/usr/bin/env python3
"""School Idol Stage's text in English, built from the game's own Japanese (#528, docs/school-idol-stage.md, "English").

One wording per term and clause: every text is split into a scope (このステージ中, このセクション中, N回の間), conditions (〜とき,
〜たび, 〜場合) and items ("<term>を<value>" sharing one verb), and each part is put into English from the tables in
data_cache/stage_text_en/ (glossary.json for terms; the clause tables to come). Numbers are never retyped: they are the game's
own `$…$` values at the card's level.

Reads the built public/data/idol-stage/ files (scripts/build_stage_data.py), not the dump.

  uv run python -I scripts/translate_stage_text.py --measure    # distinct clauses per category, after normalising
"""

from __future__ import annotations

import argparse
import json
import re
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "public" / "data" / "idol-stage"
TABLES = ROOT / "data_cache" / "stage_text_en"

WIDE = str.maketrans("０１２３４５６７８９％＋－", "0123456789%+-")
# members as the skills name them (given names), units, and moods: holes, so one clause covers them all
MEMBERS = ["花帆", "さやか", "瑠璃乃", "梢", "綴理", "慈", "吟子", "小鈴", "姫芽", "セラス", "泉", "沙知"]
UNITS = ["スリーズブーケ", "DOLLCHESTRA", "みらくらぱーく！", "Edel Note"]
MOOD_WORDS = ["ハッピー", "メロウ", "ニュートラル"]
# where a sentence breaks into clauses: its full stops, さらに / また, and a comma after a joining verb form or a condition
SPLIT = re.compile(r"。|さらに、?|また、|(?<=[しせて])、|(?<=場合)、|(?<=[時き])、|(?<=たび)、|(?<=ほど)、|(?<=後)、")


def texts() -> dict[str, set[str]]:
    """Every distinct Japanese text, by category."""
    cards = json.loads((DATA / "cards.json").read_text())
    sections = json.loads((DATA / "sections.json").read_text())
    return {
        "skills": {s["text"] for s in cards["skills"].values()},
        "sections": {s["text"] for s in sections["sections"]},
        "lives": {s["text"] for s in sections["lives"].values()},
        "gradeSkills": {s["text"] for s in sections["gradeSkills"].values()},
        "missions": {m["text"] for ms in cards["missions"].values() for m in ms},
    }


def shape(text: str) -> str:
    """The text with its numbers, names, units, moods and quoted titles turned into holes."""
    t = text.translate(WIDE).replace("\n", "")
    t = re.sub(r"\$[^$]*\$", "{n}", t)
    t = re.sub(r"\d+(?:\.\d+)?", "{k}", t)
    t = re.sub(r"《[^》]*》", "{title}", t)
    t = re.sub(r"「[^」]*」", "{skill}", t)
    t = re.sub("|".join(map(re.escape, UNITS)), "{unit}", t)
    t = re.sub(rf"(?:{'|'.join(MEMBERS)})(?:、(?:{'|'.join(MEMBERS)}))*", "{who}", t)
    return re.sub("|".join(MOOD_WORDS), "{mood}", t)


def clauses(text: str) -> list[str]:
    return [c for c in (p.strip("、 ") for p in SPLIT.split(shape(text))) if c]


def measure() -> None:
    for cat, ts in texts().items():
        n = Counter(c for t in ts for c in clauses(t))
        print(f"{cat}: {len(ts)} texts, {len(n)} distinct clauses, {sum(v == 1 for v in n.values())} used once")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--measure", action="store_true", help="count the distinct clauses per category")
    args = ap.parse_args()
    if args.measure:
        measure()


if __name__ == "__main__":
    main()
