#!/usr/bin/env python3
"""Export the game's icons for the front page's tabs (src/home/HomeTabs.tsx), and the button the Characters tab opens with.

They are built into the client, not in the asset bundles: the APK's data.unity3d (resources.assets and the scenes'
sharedassets). Each sprite is written at its full sprite rect.

The icons are the game's own line icons in its #65defc -> #938aff gradient, one per tab, in the style of its ARCHIVES
screen's tabs (ui_idolmeet_tab_icon_*), which has none for these sections:
- lives: the With×STATION tab's video camera (ui_idolmeet_tab_icon_withstation, its label cut off),
- story: the home menu's collection notebook (ui_homemenu_collection, its label cut off),
- characters: the collection screen's school idol star (ui_collection_icon_schoolidol),
- gacha: the collection screen's card list (ui_collection_icon_cardlist),
- sekai (Project SEKAI's MVs): the MUSIC VIDEO tab's note (ui_idolmeet_tab_icon_musicvideo, its label cut off).
An icon with a label under it is cut to its top band: the rows down to the first fully transparent row. And the home
menu's collection button (コレクション), the Characters tab's way into the character viewer.

Writes <out>/<name>.png; upload them to the bucket's live/ui/home/ (docs/asset-server.md).

Usage:
  uv run python -I scripts/export_home_tabs_ui.py .inspect-tmp/llll-alfa/dl/L4-5.1.0-localify-patched.apk
"""

from __future__ import annotations

import argparse
import io
import zipfile
from pathlib import Path

import UnityPy
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT = ROOT / "public" / "assets" / "live" / "ui" / "home"
# sprite -> (file name, cut the label off)
SPRITES = {
    "ui_idolmeet_tab_icon_withstation": ("tab_icon_lives", True),
    "ui_homemenu_collection": ("tab_icon_story", True),
    "ui_collection_icon_schoolidol": ("tab_icon_characters", False),
    "ui_collection_icon_cardlist": ("tab_icon_gacha", False),
    "ui_idolmeet_tab_icon_musicvideo": ("tab_icon_sekai", True),
    # the home menu's collection button (コレクション), which opens the character viewer from its tab, as the lives and
    # story tabs open theirs with the home menu's own buttons (launcher_1_0 / launcher_2_0, already in live/ui/home/)
    "ui_homemenu_collection_icon": ("ui_homemenu_collection_icon", False),
}


def top_band(img: Image.Image) -> Image.Image:
    """The icon over a label: the rows from the top down to the first fully transparent row after some ink."""
    alpha = img.getchannel("A")
    w, h = img.size
    inked = False
    for y in range(h):
        row = alpha.crop((0, y, w, y + 1)).getextrema()[1]
        if row > 0:
            inked = True
        elif inked:
            band = img.crop((0, 0, w, y))
            return band.crop(band.getbbox())
    return img.crop(img.getbbox())


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("apk", type=Path, help="the client APK, or its assets/bin/Data/data.unity3d")
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = ap.parse_args()
    if args.apk.suffix == ".apk":
        with zipfile.ZipFile(args.apk) as z:
            env = UnityPy.load(z.read("assets/bin/Data/data.unity3d"))
    else:
        env = UnityPy.load(str(args.apk))
    args.out.mkdir(parents=True, exist_ok=True)
    found = set()
    for obj in env.objects:
        if obj.type.name != "Sprite" or obj.peek_name() not in SPRITES or obj.peek_name() in found:
            continue
        sprite = obj.read()
        name, cut = SPRITES[sprite.m_Name]
        img = sprite.image.convert("RGBA")
        # pad a tightly packed sprite back to its rect (textureRectOffset is from the rect's bottom left)
        w, h = round(sprite.m_Rect.width), round(sprite.m_Rect.height)
        if img.size != (w, h):
            off = sprite.m_RD.textureRectOffset
            full = Image.new("RGBA", (w, h))
            full.paste(img, (round(off.x), h - img.height - round(off.y)))
            img = full
        if cut:
            img = top_band(img)
        buf = io.BytesIO()
        img.save(buf, "PNG", optimize=True)
        (args.out / f"{name}.png").write_bytes(buf.getvalue())
        b = sprite.m_Border
        print(f"{name}.png {img.width}x{img.height}, border L{b.x:g} B{b.y:g} R{b.z:g} T{b.w:g}, {len(buf.getvalue())} bytes")
        found.add(sprite.m_Name)
    missing = set(SPRITES) - found
    if missing:
        raise SystemExit(f"not found: {', '.join(sorted(missing))}")


if __name__ == "__main__":
    main()
