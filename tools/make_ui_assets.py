#!/usr/bin/env python3
"""The campus walk's UI pictures for Unity, from the local store: Local/ (git-ignored: game data).

- The story's little face icons (charamini_icon_face_sd_<cid>_01, the minimap's pins and the character menu) are WebP
  in the store, which Unity can't decode (Texture2D.LoadImage reads PNG and JPEG only): each becomes a PNG in
  Local/charaicon/.
- The costume thumbnails (live/costume-thumb/<id>.webp, 300x400, scripts/render_costume_thumbs.mjs: the character
  viewer's Outfit cards) and the places' thumbnails (3d/room_thumbs/<NN>.webp: the rooms, stage 38, the halls and the story sets), for the
  wardrobe's and the places' cards: JPEGs in Local/costume-thumb/ and Local/room-thumb/.
- The web cuts of the message window's font, Klee One SemiBold from the APK (the store's woff2, hasu-web-reader's
  scripts/export_novel_font.py), as TTFs in Local/fonts/ (Unity's FreeType can't open woff2): StoryFont takes them only
  without the whole font, which tools/make_game_fonts.py exports from the APK with the game's UI faces.

- The tea's (TeaParty): its story background (the night sky behind the club room) as a PNG in Local/story_bg/, its
  card from its set's thumbnail, and its sound effects, WebM in the store (Unity can't play it), as Ogg Vorbis in
  Local/sound/ by ffmpeg.

Usage: uv run --with pillow --with fonttools --with brotli python -I tools/make_ui_assets.py
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

from fontTools.ttLib import TTFont
from PIL import Image

HERE = Path(__file__).resolve().parent
LOCAL = HERE.parent / "Local"
STORE = Path(os.environ.get("HASU_ASSET_STORE", Path(os.environ.get("HASU_WEB_READER", Path.home() / "github" / "hasu-web-reader")) / "public" / "assets"))
# The Buds' eight (public/data/campus/npcs.json)
CIDS = [1031, 1032, 1033, 1041, 1042, 1043, 1051, 1052, 1021]  # (and Kozue, a guest at the club room's tea)
# the tea's (TeaParty): the night sky behind its club room, its pour and cup sounds
BACKGROUNDS = ["story_bg_image_515"]
SOUNDS = ["se_adv_pour_tea_0001", "se_adv_teacup_put_0001",
          # the boxes' (BoxParty): the lift and the put
          "se_adv_materials_lift_0001", "se_adv_materials_put_0002",
          # the fishing's (FishParty): the bite, the catch's splash
          "se_adv_loop_drown_0001", "se_adv_waterrise_0001",
          # the rafting's (RaftParty): the boat, the splash going in, the branch snapping
          "se_adv_boat_0001", "se_adv_waterfall_0001", "se_adv_woodcrush_0001"]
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
    # the tea's card: its club room set's thumbnail (ppadv133 has none: its sibling ppadv124_clubroom_9's, the same room)
    tea = STORE / "3d" / "room_thumbs" / "124_clubroom_9.webp"
    if tea.exists():
        with Image.open(tea) as im:
            im.convert("RGB").save(LOCAL / "room-thumb" / "tea.jpg", quality=90)
    else:
        print(f"missing {tea}")
    # the fishing's card: the story's picture of the school's lake at dusk (学校_湖_夕)
    lake = STORE / "story" / "backgrounds" / "story_bg_image_199.webp"
    if lake.exists():
        with Image.open(lake) as im:
            im.thumbnail((512, 288), Image.Resampling.LANCZOS)
            im.convert("RGB").save(LOCAL / "room-thumb" / "fishing.jpg", quality=90)
    else:
        print(f"missing {lake}")
    # the rafting's card: the story's picture of the lake's far shore by day (蓮ノ湖_向こう岸(昼)), where Kosuzu crosses
    far = STORE / "story" / "backgrounds" / "story_bg_image_512.webp"
    if far.exists():
        with Image.open(far) as im:
            im.thumbnail((512, 288), Image.Resampling.LANCZOS)
            im.convert("RGB").save(LOCAL / "room-thumb" / "rafting.jpg", quality=90)
    else:
        print(f"missing {far}")
    # the boxes' card: Kaho's room set's thumbnail
    boxes = STORE / "3d" / "room_thumbs" / "202_kahoroom.webp"
    if boxes.exists():
        with Image.open(boxes) as im:
            im.convert("RGB").save(LOCAL / "room-thumb" / "boxes.jpg", quality=90)
    else:
        print(f"missing {boxes}")
    bgs = LOCAL / "story_bg"
    bgs.mkdir(parents=True, exist_ok=True)
    for name in BACKGROUNDS:
        src = STORE / "story" / "backgrounds" / f"{name}.webp"
        if not src.exists():
            print(f"missing {src}")
            continue
        out = bgs / f"{name}.png"
        with Image.open(src) as im:
            im.convert("RGB").save(out)
        print(f"wrote {out}")
    sounds = LOCAL / "sound"
    sounds.mkdir(parents=True, exist_ok=True)
    ffmpeg = shutil.which("ffmpeg")
    for name in SOUNDS:
        src = STORE / "sound" / "effects" / f"{name}.webm"
        if not src.exists() or not ffmpeg:
            print(f"missing {src if ffmpeg else 'ffmpeg'}")
            continue
        out = sounds / f"{name}.ogg"
        subprocess.run([ffmpeg, "-loglevel", "error", "-y", "-i", str(src), "-vn", "-c:a", "libvorbis", "-q:a", "6", str(out)], check=True)
        print(f"wrote {out}")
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


if __name__ == "__main__":
    main()
