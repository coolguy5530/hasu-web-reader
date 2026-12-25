#!/usr/bin/env python3
"""The campus walk's UI pictures for Unity, from the local store: Local/ (git-ignored: game data).

- The story's little face icons (charamini_icon_face_sd_<cid>_01, the minimap's pins and the character menu) are WebP
  in the store, which Unity can't decode (Texture2D.LoadImage reads PNG and JPEG only): each becomes a PNG in
  Local/charaicon/.
- The costume thumbnails (live/costume-thumb/<id>.webp, 300x400, scripts/render_costume_thumbs.mjs: the character
  viewer's Outfit cards) and the places' thumbnails (3d/room_thumbs/<NN>.webp: the rooms, stage 38, the halls and the story sets), for the
  wardrobe's and the places' cards: JPEGs in Local/costume-thumb/ and Local/room-thumb/.
- The message window's font, Klee One SemiBold from the APK (the store's woff2 cut, scripts/export_novel_font.py), as a
  TTF in Local/fonts/: Unity's FreeType can't open woff2.
- The message window's UI face, Helvetica Neue Medium cut out of the Mac's HelveticaNeue.ttc, as a TTF in Local/fonts/
  (TextMeshPro 3.0.7 opens only a collection's first face).

Usage: uv run --with pillow --with fonttools --with brotli python -I tools/make_ui_assets.py
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

from fontTools.ttLib import TTCollection, TTFont
from PIL import Image

HERE = Path(__file__).resolve().parent
LOCAL = HERE.parent / "Local"
STORE = Path(os.environ.get("HASU_ASSET_STORE", Path(os.environ.get("HASU_WEB_READER", Path.home() / "github" / "hasu-web-reader")) / "public" / "assets"))
# The Buds' eight (public/data/campus/npcs.json)
CIDS = [1031, 1032, 1033, 1041, 1042, 1043, 1051, 1052]
FONTS = ["KleeOne-SemiBold-message", "KleeOne-SemiBold-novel"]
# the campus, the members' rooms, the halls' versions and the With×MEETS club rooms, and the story sets, as
# make_manifest.py lists them (CampusRooms.cs, CampusPlaces.cs); a story set's thumbnail is 3d/room_thumbs/<id without ppadv>.webp
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE))
from make_manifest import EXTRA_STAGES, ROOMS, STORY_SETS  # noqa: E402

PLACES = ["38", *ROOMS, *EXTRA_STAGES]


def thumbs(src_dir: Path, names: list[str] | None, out_dir: Path):
    """WebP thumbnails as JPEGs (Unity's LoadImage reads PNG and JPEG): every one in src_dir, or those named."""
    out_dir.mkdir(parents=True, exist_ok=True)
    srcs = [src_dir / f"{n}.webp" for n in names] if names else sorted(src_dir.glob("*.webp"))
    n = 0
    for src in srcs:
        if not src.exists():
            print(f"missing {src}")
            continue
        with Image.open(src) as im:
            im.convert("RGB").save(out_dir / f"{src.stem}.jpg", quality=90)
        n += 1
    print(f"wrote {n} to {out_dir}")


def main():
    icons = LOCAL / "charaicon"
    icons.mkdir(parents=True, exist_ok=True)
    for cid in CIDS:
        src = STORE / "assets" / "charaicon" / f"charamini_icon_face_sd_{cid}_01.webp"
        if not src.exists():
            print(f"missing {src}")
            continue
        out = icons / f"charamini_icon_face_sd_{cid}_01.png"
        with Image.open(src) as im:
            im.convert("RGBA").save(out)
        print(f"wrote {out}")
    thumbs(STORE / "live" / "costume-thumb", None, LOCAL / "costume-thumb")
    thumbs(STORE / "3d" / "room_thumbs", PLACES, LOCAL / "room-thumb")
    for place, name in (("school", "148_schoolhouse_hallway2f"), ("dorm", "190_corridor_dorm")):
        src = STORE / "3d" / "room_thumbs" / f"{name}.webp"
        if src.exists():
            with Image.open(src) as im:
                im.convert("RGB").save(LOCAL / "room-thumb" / f"{place}.jpg", quality=90)
        else:
            print(f"missing {src}")
    # a story set's card is named by its ppadv id (CampusMenu.Pictures.Place)
    for s in STORY_SETS:
        src = STORE / "3d" / "room_thumbs" / f"{s.removeprefix('ppadv')}.webp"
        if not src.exists():
            print(f"missing {src}")
            continue
        with Image.open(src) as im:
            im.convert("RGB").save(LOCAL / "room-thumb" / f"{s}.jpg", quality=90)
    # The council room has no stage thumbnail. Use the story view on its Places card.
    council = STORE / "story" / "backgrounds" / "story_bg_image_043.webp"
    if council.exists():
        with Image.open(council) as im:
            im.thumbnail((512, 288), Image.Resampling.LANCZOS)
            im.convert("RGB").save(LOCAL / "room-thumb" / "council.jpg", quality=90)
    else:
        print(f"missing {council}")
    fonts = LOCAL / "fonts"
    fonts.mkdir(parents=True, exist_ok=True)
    for name in FONTS:
        src = STORE / "story" / "novel" / f"{name}.woff2"
        if not src.exists():
            print(f"missing {src}")
            continue
        f = TTFont(src)
        f.flavor = None
        out = fonts / f"{name}.ttf"
        f.save(out)
        print(f"wrote {out}")
    # The HUD's UI face for TextMeshPro (StoryFont.UiTmp): Helvetica Neue Medium, as the UI Toolkit HUD's font
    # (CampusHud.Build). TextMeshPro 3.0.7 opens only a collection's first face (Regular), so the Mac's own Medium is
    # cut out of its .ttc into a TTF of its own, here only (a system font: never committed).
    ttc = Path("/System/Library/Fonts/HelveticaNeue.ttc")
    medium = next((f for f in TTCollection(ttc).fonts if f["name"].getDebugName(4) == "Helvetica Neue Medium"), None) if ttc.exists() else None
    if medium is None:
        print(f"no Helvetica Neue Medium in {ttc}: the message window's English and buttons take the first UI face found")
    else:
        out = fonts / "HelveticaNeue-Medium.ttf"
        medium.save(out)
        print(f"wrote {out}")


if __name__ == "__main__":
    main()
