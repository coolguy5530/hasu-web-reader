#!/usr/bin/env python3
"""Each member's story lines, for the character viewer's "Save PNG with a line" picker.

Reads the compiled scenarios (public/data/scenarios/*.json, scripts/build_scenarios.py) and writes
public/data/story_lines/<characterId>.json: every dialogue line spoken by that character alone (`characterId`, so
not "花帆＆さやか"), in the story's order (public/data/story_index.json), with its English where the reader has one
(the reader's own order: curated, Riimuda, Idol Story, Hasu-KO).

  {"parts": [["103-ep1-part1", "103期 April · PART 1"], ...], "lines": [[part, "あたしの夢を…", "Nothing can…"], ...]}

Usage: uv run scripts/make_story_lines.py
"""
from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "public" / "data"
EN_ORDER = ["en_curated", "en_riimuda", "en_idolst", "en_hasuko"]


def main():
    index = json.loads((DATA / "story_index.json").read_text(encoding="utf-8"))
    order: list[tuple[str, str]] = []
    for series in index["series"]:
        for part in series["parts"]:
            order.append((part["slug"], f"{series['yearText']} {series['monthText']} · {part['label']}"))
    by_char: dict[int, dict] = defaultdict(lambda: {"parts": [], "lines": []})
    for slug, label in order:
        path = DATA / "scenarios" / f"{slug}.json"
        if not path.exists():
            continue
        scenario = json.loads(path.read_text(encoding="utf-8"))
        for turn in scenario["turns"]:
            cid = turn.get("characterId")
            text = (turn.get("textJp") or "").strip()
            if turn.get("type") != "dialogue" or not cid or not text:
                continue
            tr = turn.get("translations") or {}
            en = next((tr[k]["text"].strip() for k in EN_ORDER if tr.get(k, {}).get("text")), None)
            out = by_char[cid]
            if not out["parts"] or out["parts"][-1][0] != slug:
                out["parts"].append([slug, label])
            out["lines"].append([len(out["parts"]) - 1, text, en])
    dest = DATA / "story_lines"
    dest.mkdir(exist_ok=True)
    for cid, out in sorted(by_char.items()):
        path = dest / f"{cid}.json"
        path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"{path.relative_to(ROOT)}: {len(out['lines'])} lines, {path.stat().st_size / 1e3:.0f} kB")


if __name__ == "__main__":
    main()
