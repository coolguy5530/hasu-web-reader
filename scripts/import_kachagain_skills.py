#!/usr/bin/env python3
"""English card names and School Idol Stage skill text from kachagain's card list, for the card page (#156,
docs/card-viewer.md). The user's pick on 2026-12-19; the page credits kachagain and links to it.

kachagain.com/linklike/cards.php has one table per card (367 on 2026-12-19): its title in English ("<name> <member>
<rarity>"), the art file names (image_card_full_<card id>, which gives the card series) and the three skills: special
skill, skill and passive, each with its icon file (icon_skill_<SkillIcon>, the game's CardSkillSeriesRecord.SkillIcon),
an English name and a text whose numbers are written as Lv.1..Lv.14 ranges ("by 20..50%").

Writes them as they are, keyed by the game's ids, to data_cache/kachagain_skills_en.json: {series: {"name": str,
"skills": [[slot (0 special, 1 skill, 2 passive), icon, name, text], …]}}. scripts/card_details.py (the catalog build)
matches each to the card's skills by slot and icon and keeps it only where template() says it describes the game's
5.1.0 effect; the page fills its ranges with the game's numbers at the chosen level. Rhythm-game skills aren't on
kachagain.

Usage:
  uv run python -I scripts/import_kachagain_skills.py [--html saved/cards.php.html]
"""

from __future__ import annotations

import argparse
import html
import json
import re
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
URL = "https://kachagain.com/linklike/cards.php"
OUT = ROOT / "data_cache" / "kachagain_skills_en.json"
KINDS = {"Special skill": 0, "Skill": 1, "Passive skill": 2}  # the card page's School Idol Stage order
NUM = r"[+-]?\d+(?:\.\d+)?"


def jp_numbers(text: str) -> list[str]:
    return re.findall(r"\$([^$]*)\$", text)


def bare(n: str) -> float:
    return float(re.sub(r"[^\d.]", "", n) or "nan")


def close(en: float, jp: float) -> bool:
    """kachagain rounds (3..8 for the game's 3.2..8) and some values were rebalanced after it wrote them (10 for 11);
    the page shows the game's numbers, so a range only has to be about the same."""
    return abs(en - jp) <= max(0.5, 0.1 * abs(jp))


def template(en: str, jp_levels: list[str]) -> str | None:
    """The English text with its ranges as {0}, {1}, … (the n-th $…$ number of the game's text at the chosen level) if
    it describes the same effect as the game's 5.1.0 text: as many ranges as numbers that change with the level, each
    about the game's Lv.1 and top-level values. A text without ranges has to name only numbers the game's text has.
    Anything else (an effect the game changed after kachagain wrote it up) gives None."""
    ranges = list(re.finditer(rf"({NUM})\.\.({NUM})", en))
    lo, hi = jp_numbers(jp_levels[0]), jp_numbers(jp_levels[-1])
    if len(lo) != len(hi):
        return None
    changing = [i for i, (a, b) in enumerate(zip(lo, hi)) if a != b]
    esc = lambda t: t.replace("{", "{{").replace("}", "}}")  # noqa: E731
    if not ranges:
        jp_nums = {float(n) for t in (jp_levels[0], jp_levels[-1]) for n in re.findall(r"\d+(?:\.\d+)?", t)}
        return esc(en) if not changing and all(float(n) in jp_nums for n in re.findall(r"\d+(?:\.\d+)?", en)) else None
    if len(ranges) != len(changing):
        return None
    out, last = [], 0
    for m, i in zip(ranges, changing):
        if not close(float(m[1]), bare(lo[i])) or not close(float(m[2]), bare(hi[i])):
            return None
        out += [esc(en[last:m.start()]), f"{{{i}}}"]
        last = m.end()
    out.append(esc(en[last:]))
    return "".join(out)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--html", type=Path, help="a saved copy of cards.php (default: download it)")
    args = ap.parse_args()
    if args.html:
        page = args.html.read_text(encoding="utf-8")
    else:
        req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0 (hasu-web-reader card page; credits kachagain)"})
        page = urllib.request.urlopen(req, timeout=120).read().decode("utf-8")

    out: dict[str, dict] = {}
    for block in re.split(r"<div class='card-table'", page)[1:]:
        art = re.search(r"image_card_full_(\d{8})", block)
        title = re.search(r"<span class='cardfulltitle'>(.*?)</span>", block)
        if not art or not title:
            continue
        # the title is "<card name> <member first name(s)> <rarity>"; the name is what's before the member
        name = html.unescape(title[1]).strip()
        name = re.sub(r"\s+(?:[A-Z][a-z]+(?:\s*(?:&|and|＆)\s*[A-Z][a-z]+)*)\s+m?(?:UR|SR|R|BR|LR|DR)$", "", name)
        skills = [
            [KINDS[kind], int(icon), html.unescape(sname).strip(), re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", text))).strip()]
            for kind, icon, sname, text in re.findall(
                r"<th width='126'>(Special skill|Skill|Passive skill)(?:<br>[^<]*)?</th><td class='skill'[^>]*icon_skill_(\d+)\.png[^>]*>"
                r"<b>(.*?)</b><br>(.*?)</td>", block)
        ]
        out[str(int(art[1]) // 10)] = {"name": name, "skills": skills}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(dict(sorted(out.items())), ensure_ascii=False, indent=0) + "\n", encoding="utf-8")
    print(f"{len(out)} cards, {sum(len(c['skills']) for c in out.values())} skills -> {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
