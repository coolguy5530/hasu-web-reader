#!/usr/bin/env python3
"""School Idol Stage's card pictures for the browser (docs/school-idol-stage.md).

  uv run --group data scripts/export_stage_cards.py [--art-only] [--force] [art jacket frame chara logo]

--art-only leaves the sheet; kinds named are the only one-by-one pictures made, and the sheet is left too (all of them and the sheet
when none is); a picture already there is left unless --force. STAGE_CARDS_OUT writes elsewhere.

Writes public/assets/live/idol-stage/cards/:
- cards.json {"sprites", "digits", "pages"} and cards-<n>.webp: every small card frame (image_card_frame_small_*), section icon, mode icon,
  a member's in the combo's row, and the three sets of cost digits, as in export_stage_ui.py;
- art/<CardDatas id>.webp: the card's middle vertical picture, for the library's cards and the ones they add;
- jacket/<JacketId>.webp: the songs';
- frame/<name>.webp: each member's deck frame (image_deck_frame_{panel_base,main,side,icon,name}_<CharactersId>) and the free ones, and
  chara/<CardSeriesId>.webp: a card's cut-out (image_deck_frame_chara_*), for the result's play report (TPopupPlayReport.BindUI);
- logo/<GrandPrixId>.webp: each personal Live Grand Prix's logo (image_grand_prix_logo_*, TPopupVirtualLoveLiveTop._liveGrandPrixLogo).
"""

from __future__ import annotations

import json
import os
import re
import sys
from concurrent.futures import ThreadPoolExecutor

from build_live_index import DATA
from build_stage_data import CAPTURE, rows
from build_stage_data import OUT as DATA_OUT
from card_details import ROOT
from export_stage_scene import Sheet, digit_sheet
from pathlib import Path

from glb_webp_textures import save_webp
from unity_assets import BundleIndex

OUT = Path(os.environ["STAGE_CARDS_OUT"]) if "STAGE_CARDS_OUT" in os.environ else ROOT / "public" / "assets" / "live" / "idol-stage" / "cards"
# (the skill icons are the card pages', gacha/icon/skill/ by scripts/export_card_icons.py: one copy since 2026-12-26)
KINDS = ("art", "jacket", "frame", "chara", "logo")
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
    names = [c for c in INDEX.by_container if re.fullmatch(r"image_card_frame_small_(gauge_)?(token_)?[\d_]+", c) or re.fullmatch(r"icon_section_\d+|icon_mode_o(n|ff)_\d+_ingame|ui_ingame_link_signal_\d+|ui_combo_induce_icon_\d+", c)]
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
    if dest.exists() and "--force" not in sys.argv:
        return
    if not INDEX.record(name):
        print("no", name)
        return
    o = sprite(name).read()
    save_webp(whole(o) if kind in ("frame", "chara", "logo") else o.image, dest)


def whole(o):
    """A tightly packed sprite at its own rect: the packed part where it sits in it (textureRectOffset, from the bottom left), the
    rest clear, as an Image draws it. The deck frames and cut-outs are packed so (a cut-out's rect 240 x 320, its part about 183 x 296);
    the card art and jackets aren't (none of 1,955, 2026-12-26)"""
    from PIL import Image

    img, rect, at = o.image, o.m_Rect, o.m_RD.textureRectOffset
    w, h = round(rect.width), round(rect.height)
    out = Image.new("RGBA", (w, h))
    out.paste(img, (round(at.x), h - round(at.y) - img.height))
    return out


if __name__ == "__main__":
    kinds = [a for a in sys.argv[1:] if a in KINDS] or list(KINDS)
    for d in kinds:
        (OUT / d).mkdir(parents=True, exist_ok=True)
    # (kinds named: only those pictures, not the sheet)
    if "--art-only" not in sys.argv and not any(a in KINDS for a in sys.argv[1:]):
        sheet()
    lib = json.loads((DATA_OUT / "cards.json").read_text())
    # the library's cards, the ドレスカード and extra special appeals they add, and the recorded deck
    cards = {c["id"] for c in lib["cards"]} | set(CAPTURE["deck"].values()) | {t["card"] for ts in lib["appealTokens"].values() for t in ts}
    cards |= {e["d"]["TOKEN_CARD_RESOURCE_ID"][1] for e in lib["effects"].values() if "TOKEN_CARD_RESOURCE_ID" in e["d"]}
    # from its third training on a card keeps the second's picture (CardDatasMasterExtension.GetCardImageMiddleVerticalAddressExists)
    second = {r["CardSeriesId"]: r["Id"] for r in rows("CardDatas").values() if r["EvolveTimes"] == "2"}
    def picture(c: int) -> int:
        r = rows("CardDatas").get(str(c))
        return int(second[r["CardSeriesId"]]) if r and int(r["EvolveTimes"]) >= 3 else c
    work = [("art", f"image_card_middle_vertical_{picture(c):08d}", c) for c in sorted(cards)] + [
        ("jacket", f"image_music_thumbnail_{m['JacketId']}", int(m["JacketId"])) for m in rows("Musics").values()]
    # the play report: the members' deck frames and the free one's, and the cut-out of a card with a Spine model
    # (CardDatasMasterExtension.DeckFrameCharaResourceExists), by its series (CardDatasRecord.GetImageDeckFrameCharaAddress)
    work += [("frame", c, c) for c in INDEX.by_container if re.fullmatch(r"image_deck_frame_(panel_base|main|side|icon|name)_(\d{4}|free(_\d\d)?)", c)]
    series = {int(r["CardSeriesId"]) for c in cards if (r := rows("CardDatas").get(str(c))) and r["SpineId"] != "0"}
    work += [("chara", f"image_deck_frame_chara_{s:07d}", s) for s in sorted(series)]
    work += [("logo", f"image_grand_prix_logo_{r['Id']}", int(r["Id"])) for r in rows("GrandPrix").values() if r["GrandPrixType"] == "1"]
    work = [w for w in work if w[0] in kinds]
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(lambda w: single(*w), work))
    for d in kinds:
        a = list((OUT / d).glob("*.webp"))
        print(f"{len(a)} {d}, {sum(p.stat().st_size for p in a) // 1024} KB")
