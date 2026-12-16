#!/usr/bin/env python3
"""Export the game's home footer and home menu sprites for the front page (src/home/GameHome.tsx).

They are built into the client, not in the asset bundles: the APK's data.unity3d (resources.assets), on the
HeadFootCanvas prefab's Footer (CommonFooter) and HomeMenu. Each sprite is written at its full sprite rect, so a
9-sliced one keeps the borders the game slices it by (ui_footer_bg is packed 3 px short at the top).

Writes <out>/<sprite>.png; upload them to the bucket's live/ui/home/ (docs/asset-server.md).

Usage:
  uv run python -I scripts/export_home_menu_ui.py .inspect-tmp/llll-alfa/dl/L4-5.1.0-localify-patched.apk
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
SPRITES = (
    "ui_footer_bg",  # the footer's white bar (9-sliced: left/right 60, top 80)
    "ui_footer_returnbtn",
    "ui_footer_homebtn",
    "ui_footer_menubtn_line",  # the MENU button's two lines
    "ui_homemenu_contentwindow_kado60",  # the menu's window (9-sliced: 80 all round)
)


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
        name = sprite.m_Name
        img = sprite.image
        # pad a tightly packed sprite back to its rect (textureRectOffset is from the rect's bottom left)
        w, h = round(sprite.m_Rect.width), round(sprite.m_Rect.height)
        if img.size != (w, h):
            off = sprite.m_RD.textureRectOffset
            full = Image.new("RGBA", (w, h))
            full.paste(img, (round(off.x), h - img.height - round(off.y)))
            img = full
        buf = io.BytesIO()
        img.save(buf, "PNG", optimize=True)
        (args.out / f"{name}.png").write_bytes(buf.getvalue())
        b = sprite.m_Border
        print(f"{name}.png {w}x{h}, border L{b.x:g} B{b.y:g} R{b.z:g} T{b.w:g}, {len(buf.getvalue())} bytes")
        found.add(name)
    missing = set(SPRITES) - found
    if missing:
        raise SystemExit(f"not found: {', '.join(sorted(missing))}")


if __name__ == "__main__":
    main()
