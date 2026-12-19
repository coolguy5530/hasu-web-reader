#!/usr/bin/env python3
"""English card names and School Idol Stage skill text from kachagain's card list, for the card page (#156,
docs/card-viewer.md). The user's pick on 2026-12-19; the page credits kachagain and links to it.

kachagain.com/linklike/cards.php has one table per card (367 on 2026-12-19): its title in English ("<name> <member>
<rarity>"), the art file names (image_card_full_<card id>, which gives the card series) and the three skills: special
skill, skill and passive, each with its icon file (icon_skill_<SkillIcon>, the game's CardSkillSeriesRecord.SkillIcon),
an English name and a text whose numbers are written as Lv.1..Lv.14 ranges ("by 20..50%").

Each skill is matched to the card's skills by kind and icon, and its ranges are checked against the game's own text:
the n-th range has to run from the n-th $…$ number at Lv.1 to the n-th at Lv.14 of the Japanese text (numbers that
don't change with the level are written plainly in both). A skill whose ranges match (template()) is kept as a template, the
text with each range as {0}, {1}, … for the page to fill with the game's numbers at the chosen level; one that doesn't
(the game changed the skill after kachagain wrote it up) is left out, so the page shows the game's Japanese for it.
Rhythm-game skills aren't on kachagain.

Writes data_cache/kachagain_skills_en.json: {series: {"name": str, "skills": {skill series id: {"n": str, "t": template}}}}. Run before scripts/build_gacha_catalog.py, which puts each card's entry into its page file.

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
CARDS = ROOT / "public" / "data" / "cards"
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
    stats = {"cards": 0, "skills": 0, "matched": 0, "unmatched": 0}
    for block in re.split(r"<div class='card-table'", page)[1:]:
        art = re.search(r"image_card_full_(\d{8})", block)
        title = re.search(r"<span class='cardfulltitle'>(.*?)</span>", block)
        if not art or not title:
            continue
        series = int(art[1]) // 10
        page_file = CARDS / f"{series}.json"
        if not page_file.exists():
            continue
        card = json.loads(page_file.read_text(encoding="utf-8"))
        # the title is "<card name> <member first name(s)> <rarity>"; the name is what's before the member
        name = html.unescape(title[1]).strip()
        name = re.sub(r"\s+(?:[A-Z][a-z]+(?:\s*(?:&|and|＆)\s*[A-Z][a-z]+)*)\s+m?(?:UR|SR|R|BR|LR|DR)$", "", name)
        skills: dict[str, dict] = {}
        for kind, icon, sname, text in re.findall(
                r"<th width='126'>(Special skill|Skill|Passive skill)(?:<br>[^<]*)?</th><td class='skill'[^>]*icon_skill_(\d+)\.png[^>]*>"
                r"<b>(.*?)</b><br>(.*?)</td>", block):
            slot = KINDS[kind]
            ids = {st["sis"][slot] for st in card["stages"] if st["sis"][slot]}
            ids = [i for i in ids if card["skills"][i].get("i") == int(icon)]
            if not ids:
                stats["unmatched"] += 1
                continue
            en = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", text))).strip()
            for sid in ids:
                stats["skills"] += 1
                if tpl := template(en, card["skills"][sid]["t"]):
                    skills[sid] = {"n": html.unescape(sname).strip(), "t": tpl}
                    stats["matched"] += 1
        out[str(series)] = {"name": name, "skills": skills}
        stats["cards"] += 1
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(dict(sorted(out.items())), ensure_ascii=False, indent=0) + "\n", encoding="utf-8")
    print(f"{stats['cards']} cards, {stats['skills']} skills, {stats['matched']} matching the game's 5.1.0 text, "
          f"{stats['unmatched']} with no skill of that kind and icon -> {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
