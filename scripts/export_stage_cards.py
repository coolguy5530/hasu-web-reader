#!/usr/bin/env python3
"""School Idol Stage's card pictures for the browser (docs/school-idol-stage.md).

  uv run --group data scripts/export_stage_cards.py [--art all] [--art-only]

Writes public/assets/idol-stage/cards/:
- cards.json {"sprites", "digits", "pages"} and cards-<n>.webp: every small card frame (image_card_frame_small_*), section icon and
  the three sets of cost digits, as in export_stage_ui.py;
- icon/<SkillIcon>.webp: skill icons (icon_skill_*), of the same cards' skills;
- art/<CardDatas id>.webp: the card's middle vertical picture (CardDatasRecord.GetCardImageMiddleVerticalAddress), for the sets' cards,
  or every card's.
"""

from __future__ import annotations

import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor

from build_live_index import DATA
from build_stage_data import SETS, build, rows
from card_details import ROOT
from export_stage_scene import Sheet, digit_sheet
from glb_webp_textures import save_webp
from unity_assets import BundleIndex

OUT = ROOT / "public" / "assets" / "idol-stage" / "cards"
INDEX = BundleIndex(DATA / ".inspect-tmp" / "ios_index.jsonl")


def sprite(name: str):
    env = INDEX.load_env(name)
    return next(o for o in env.objects if o.type.name == "Sprite" and o.read().m_Name == name)


class Bundles:
    """What digit_sheet asks of a scene, over bundles (they carry their own type trees)."""

    def __init__(self, env):
        self.files = {o.assets_file.name.lower(): o.assets_file for o in env.objects}

    @staticmethod
    def tree(o):
        return o.read_typetree()

    def deref(self, p, af):
        if not p["m_PathID"]:
            return None
        f = self.files[af.externals[p["m_FileID"] - 1].path.split("/")[-1].lower()] if p["m_FileID"] else af
        return f.objects.get(p["m_PathID"])


def sheet() -> None:
    names = [c for c in INDEX.by_container if re.fullmatch(r"image_card_frame_small_(gauge_)?(token_)?[\d_]+", c) or re.fullmatch(r"icon_section_\d+", c)]
    s, digits = Sheet(), {}
    with ThreadPoolExecutor(6) as pool:
        for name, o in zip(names, pool.map(sprite, names)):
            s.add(o, name)
    for i in (1, 2, 3):
        env, _ = INDEX.load_closure(f"spriteasset_card_view_num_card_ap_{i}")
        o = next(o for o in env.objects if o.type.name == "MonoBehaviour" and "m_SpriteGlyphTable" in o.read_typetree())
        digit_sheet(Bundles(env), s, digits, o)
    pages = s.pack(OUT, "cards")
    (OUT / "cards.json").write_text(json.dumps({"sprites": s.sprites, "digits": digits, "pages": pages}, separators=(",", ":")))
    print(f"{len(names)} pictures, {len(s.same)} different, on {len(pages)} pages {pages}; digits {list(digits)}")


def single(kind: str, name: str, i: int) -> None:
    dest = OUT / kind / f"{i}.webp"
    if dest.exists():
        return
    if not INDEX.record(name):
        print("no", name)
        return
    save_webp(sprite(name).read().image, dest)


if __name__ == "__main__":
    for d in ("art", "icon"):
        (OUT / d).mkdir(parents=True, exist_ok=True)
    if "--art-only" not in sys.argv:
        sheet()
    if "all" in sys.argv:
        cards = {int(k) for k in rows("CardDatas")}
        icons = {int(r["SkillIcon"]) for r in rows("CardSkillSeries").values()}
    else:
        built = [build(n, spec) for n, spec in SETS.items()]
        cards = {c["id"] for s in built for d in s["deck"] for c in (d["main"], *d["sides"]) if c}
        icons = {k["icon"] for s in built for k in s["skills"].values()}
    work = [("art", f"image_card_middle_vertical_{c:08d}", c) for c in sorted(cards)] + [("icon", f"icon_skill_{i:08d}", i) for i in sorted(icons)]
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(lambda w: single(*w), work))
    for d in ("art", "icon"):
        a = list((OUT / d).glob("*.webp"))
        print(f"{len(a)} {d}, {sum(p.stat().st_size for p in a) // 1024} KB")
