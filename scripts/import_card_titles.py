#!/usr/bin/env python3
"""Build data_cache/card_titles_en.json mapping every card series' Japanese title to English (#156, docs/card-viewer.md).

Sources, in priority order:
1. kachagain (data_cache/kachagain_skills_en.json): 126 unique titles (367 cards), already credited on the card page.
2. Official English song titles (data_cache/hasu_song_titles.json): 47 more song-titled cards.
3. Idol Story (idol.st/LinkLike/cards/) + curated fills for the remaining 29 non-song titles (105th term & collabs).

Usage:
  uv run python -I scripts/import_card_titles.py
"""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CARDS_JSON = ROOT / "public" / "data" / "cards.json"
KACH_JSON = ROOT / "data_cache" / "kachagain_skills_en.json"
SONGS_JSON = ROOT / "data_cache" / "hasu_song_titles.json"
OUT = ROOT / "data_cache" / "card_titles_en.json"

# English titles for the 29 card titles not in kachagain or hasu_song_titles.json
# (from idol.st/LinkLike/cards/ and official BanG Dream! / Hasunosora English names, plus 103rd class matching kachagain's 101st/102nd).
EXTRA_TITLES: dict[str, tuple[str, str]] = {
    "105/刹那&セラニャン": ("105/Setsuna & Ceranyan", "translated"),
    "B.G.P. 撮影係": ("B.G.P. Photographer", "translated"),
    "FIRE BIRD": ("FIRE BIRD", "idol.st"),
    "Her-bath-rium": ("Her-bath-rium", "idol.st"),
    "Jolie Mademoiselle": ("Jolie Mademoiselle", "idol.st"),
    "On your mark/102": ("On your mark/102", "idol.st"),
    "Oracle Étude": ("Oracle Étude", "idol.st"),
    "Poupée en Lotus": ("Poupée en Lotus", "idol.st"),
    "Reflection in the mirror/102": ("Reflection in the mirror/102", "idol.st"),
    "Sparkly Spot/102": ("Sparkly Spot/102", "idol.st"),
    "いちご123": ("Ichigo 123", "idol.st"),
    "もういちど ルミナス": ("Mou Ichido Luminous", "idol.st"),
    "キミがいなくちゃっ！": ("Kimi ga Inakucha!", "idol.st"),
    "ノヴァホワイト": ("Nova White", "idol.st"),
    "再臨の車窓": ("Sairin no Shasou", "idol.st"),
    "四蓮琴之武": ("Si Lianqin Zhi Wu", "idol.st"),
    "四蓮琴之虎": ("Si Lianqin Zhi Hu", "idol.st"),
    "四蓮琴之雀": ("Si Lianqin Zhi Que", "idol.st"),
    "四蓮琴之龍": ("Si Lianqin Zhi Long", "idol.st"),
    "壱雫空": ("Hitoshizuku", "idol.st"),
    "廻天の車窓": ("Kaiten no Shasou", "idol.st"),
    "想造の地平から": ("Souzou no Chihei kara", "idol.st"),
    "拝啓、未来の君へ": ("Haikei, Mirai no Kimi e", "idol.st"),
    "眺望の地平から": ("Choubou no Chihei kara", "idol.st"),
    "翠鱗舞": ("Jade Scale Dance", "idol.st"),
    "蒼のツバメ": ("Ao no Tsubame", "idol.st"),
    "蓮ノ空女学院スクールアイドルクラブ103期生": ("Hasunosora School Idol Club 103rd generation student", "translated"),
    "醒悟の地平から": ("Seigo no Chihei kara", "idol.st"),
    "魔法少女リズミックハート３": ("Magical Girl Rhythmic Heart 3", "idol.st"),
}


def main() -> None:
    cards = json.loads(CARDS_JSON.read_text(encoding="utf-8"))["cards"]
    kach = json.loads(KACH_JSON.read_text(encoding="utf-8"))
    songs = json.loads(SONGS_JSON.read_text(encoding="utf-8"))["titles"]

    kach_by_jp: dict[str, str] = {}
    for sid, c in cards.items():
        if sid in kach and kach[sid].get("name"):
            kach_by_jp.setdefault(c["name"], kach[sid]["name"])

    titles: dict[str, str] = {}
    sources: dict[str, int] = {}
    missing: list[str] = []
    for jp in sorted({c["name"] for c in cards.values()}):
        if jp in kach_by_jp:
            titles[jp] = kach_by_jp[jp]
            sources["kachagain"] = sources.get("kachagain", 0) + 1
        elif jp in songs:
            titles[jp] = songs[jp]
            sources["song_titles"] = sources.get("song_titles", 0) + 1
        elif jp in EXTRA_TITLES:
            titles[jp], src = EXTRA_TITLES[jp]
            sources[src] = sources.get(src, 0) + 1
        else:
            missing.append(jp)

    if missing:
        raise SystemExit(f"Missing EN card titles ({len(missing)}): {missing}")

    out = {
        "_source": "English card titles from kachagain (kachagain.com/linklike/cards.php), official song titles (hasu_song_titles.json), and Idol Story (idol.st/LinkLike/cards/).",
        "titles": titles,
    }
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{len(titles)} unique titles (all {len(cards)} cards) -> {OUT.relative_to(ROOT)} {sources}")


if __name__ == "__main__":
    main()
