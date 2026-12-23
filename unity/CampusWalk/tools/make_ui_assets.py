#!/usr/bin/env python3
"""The campus walk's UI pictures for Unity, from the local store: unity/CampusWalk/Local/ (git-ignored: game data).

- The story's little face icons (charamini_icon_face_sd_<cid>_01, the minimap's pins and the character menu) are WebP
  in the store, which Unity can't decode (Texture2D.LoadImage reads PNG and JPEG only): each becomes a PNG in
  Local/charaicon/.
- The message window's font, Klee One SemiBold from the APK (the store's woff2 cut, scripts/export_novel_font.py), as a
  TTF in Local/fonts/, in case Unity's FreeType can't open the woff2 itself (StoryFont.cs tries the store's first).

Usage: uv run --with pillow --with fonttools --with brotli python -I unity/CampusWalk/tools/make_ui_assets.py
"""
from __future__ import annotations

import os
from pathlib import Path

from fontTools.ttLib import TTFont
from PIL import Image

HERE = Path(__file__).resolve().parent
LOCAL = HERE.parent / "Local"
STORE = Path(os.environ.get("HASU_ASSET_STORE", Path.home() / "github" / "hasu-web-reader" / "public" / "assets"))
# The Buds' eight (public/data/campus/npcs.json)
CIDS = [1031, 1032, 1033, 1041, 1042, 1043, 1051, 1052]
FONTS = ["KleeOne-SemiBold-message", "KleeOne-SemiBold-novel"]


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
