#!/usr/bin/env python3
"""Export the game's icons and home-menu sprites for the front page's navigation (src/home/HomeNav.tsx).

They are built into the client, not in the asset bundles: the APK's data.unity3d (resources.assets and the scenes'
sharedassets). Each sprite is written at its full sprite rect.

The icons are the game's own line icons in its #65defc -> #938aff gradient, one per tab, in the style of its ARCHIVES
screen's tabs (ui_idolmeet_tab_icon_*), which has none for these sections:
- lives: the With×STATION tab's video camera (ui_idolmeet_tab_icon_withstation, its label cut off),
- story: the home menu's collection notebook (ui_homemenu_collection, its label cut off),
- characters: the collection screen's school idol star (ui_collection_icon_schoolidol),
- gacha: the gacha screen's card ticket (ui_gacha_main_money_card_icon; the game has no gacha line icon, so the bar
  draws it as a silhouette in the gradient, the user's pick on 2026-12-21),
- cards (the phone bar's link to the card collection, cards.html): the collection screen's card list
  (ui_collection_icon_cardlist, カード一覧; the Gacha tab's until 2026-12-21),
- sekai (Project SEKAI's MVs): the MUSIC VIDEO tab's note (ui_idolmeet_tab_icon_musicvideo, its label cut off).
- stage (the beta's School Idol Stage, in the 3D Viewer's slot of the phone bar there): the collection screen's song list
  (ui_collection_icon_musiclist, 楽曲一覧, the Stage's songs; the game has no line icon for the Stage itself, only the
  home menu's widget pills and its logo).
An icon with a label under it is cut to its top band: the rows down to the first fully transparent row. And the
screens' title bar, ui_common_title_bg (1080 x 100, its diamonds in the right 200, which the game 9-slices), for the
Story tab's heading.

The home menu (HeadFootCanvas's Footer/HomeMenu, src/home/HomeNav.tsx), at full size:
- ui_footer_menubtn_line: the MENU button's two lines (100 x 6),
- ui_homemenu_contentwindow_kado60: the menu's window (164 x 164, 9-sliced 80 all round),
- ui_homemenu_batch_feslive / ui_homemenu_batch_withmeets: スクールアイドルコネクト's badges (280 x 48, 330 x 48),
- the eight icon tiles' icons (Icons): ui_homemenu_{missionicon,presenticon,shopicon,collection,circleicon,
  announceicon,friendicon} (their names drawn in under them) and SubMenu's four 72 x 72
  ui_homemenu_{itemicon,soundsettingicon,settingicon,etcicon}_mini.

Writes <out>/<name>.png; upload them to the bucket's live/ui/home/ (docs/asset-server.md).

`--launchers` writes the game widget's two pictures instead, from the asset bundles (the iOS bundle index), as WebP:
launcher_4_0 (School Idol Stage) and launcher_5_0 (School Idol Show), 441 x 218 each, the pictures
LauncherBannerImage.ImagePath gives when no launcherbanners.tsv row is running (GameDefine.eDisplayPosition 4 and 5).

Usage:
  uv run python -I scripts/export_home_tabs_ui.py .inspect-tmp/llll-alfa/dl/L4-5.1.0-localify-patched.apk
  uv run python -I scripts/export_home_tabs_ui.py --launchers
"""

from __future__ import annotations

import argparse
import io
import sys
import zipfile
from pathlib import Path

import UnityPy
from PIL import Image

# the shared local store (the main checkout's public/assets, CLAUDE.md "Workflow"), also from a worktree
DEFAULT_OUT = Path.home() / "github" / "hasu-web-reader" / "public" / "assets" / "live" / "ui" / "home"
# (sprite, file name, cut the label off); a sprite may make more than one file (the collection notebook: the Story tab's
# icon and the menu's tile)
OUTPUTS = [
    ("ui_idolmeet_tab_icon_withstation", "tab_icon_lives", True),
    ("ui_homemenu_collection", "tab_icon_story", True),
    ("ui_collection_icon_schoolidol", "tab_icon_characters", False),
    ("ui_collection_icon_cardlist", "tab_icon_cards", False),
    ("ui_gacha_main_money_card_icon", "tab_icon_gacha", False),
    ("ui_idolmeet_tab_icon_musicvideo", "tab_icon_sekai", True),
    ("ui_collection_icon_musiclist", "tab_icon_stage", False),
    # the screens' title bar (SceneTitle on 活動記録, level24), the Story row's heading (src/home/story.tsx)
    ("ui_common_title_bg", "ui_common_title_bg", False),
    # the home menu (HomeMenu on HeadFootCanvas), the front page's MENU and its window (src/home/HomeNav.tsx)
    ("ui_footer_menubtn_line", "ui_footer_menubtn_line", False),
    ("ui_homemenu_contentwindow_kado60", "ui_homemenu_contentwindow_kado60", False),
    ("ui_homemenu_batch_feslive", "ui_homemenu_batch_feslive", False),
    ("ui_homemenu_batch_withmeets", "ui_homemenu_batch_withmeets", False),
    # the window's eight icon tiles (Icons: Mission ... SubMenu), each icon at its own size
    ("ui_homemenu_missionicon", "ui_homemenu_missionicon", False),
    ("ui_homemenu_presenticon", "ui_homemenu_presenticon", False),
    ("ui_homemenu_shopicon", "ui_homemenu_shopicon", False),
    ("ui_homemenu_collection", "ui_homemenu_collection", False),
    ("ui_homemenu_circleicon", "ui_homemenu_circleicon", False),
    ("ui_homemenu_announceicon", "ui_homemenu_announceicon", False),
    ("ui_homemenu_friendicon", "ui_homemenu_friendicon", False),
    ("ui_homemenu_itemicon_mini", "ui_homemenu_itemicon_mini", False),
    ("ui_homemenu_soundsettingicon_mini", "ui_homemenu_soundsettingicon_mini", False),
    ("ui_homemenu_settingicon_mini", "ui_homemenu_settingicon_mini", False),
    ("ui_homemenu_etcicon_mini", "ui_homemenu_etcicon_mini", False),
]
# the game widget's halves (HomeMenu's GameWidget: SchoolIdolStage, SchoolIdolShow), in the asset bundles
LAUNCHERS = ["launcher_4_0", "launcher_5_0"]
SPRITES: dict[str, list[tuple[str, bool]]] = {}
for _sprite, _name, _cut in OUTPUTS:
    SPRITES.setdefault(_sprite, []).append((_name, _cut))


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


def export_launchers(out: Path) -> None:
    """The game widget's pictures, as the menu's other launcher pictures are stored (WebP, lossy)."""
    # the bundle index (and the data root) only for this mode
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import unity_assets as UA
    from build_live_index import DATA

    index = UA.BundleIndex(str(DATA / ".inspect-tmp" / "ios_index.jsonl"))
    for name in LAUNCHERS:
        sprite = next((o.read() for o in index.load_env(name).objects if o.type.name == "Sprite" and o.peek_name() == name), None)
        if sprite is None:
            raise SystemExit(f"no sprite {name} in its bundle")
        img = sprite.image.convert("RGBA")
        buf = io.BytesIO()
        img.save(buf, "WEBP", quality=90, method=6)
        (out / f"{name}.webp").write_bytes(buf.getvalue())
        print(f"{name}.webp {img.width}x{img.height}, {len(buf.getvalue())} bytes")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("apk", type=Path, nargs="?", help="the client APK, or its assets/bin/Data/data.unity3d")
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--launchers", action="store_true", help="the game widget's pictures, from the asset bundles")
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    if args.launchers:
        if args.apk is not None:
            ap.error("--launchers reads the asset bundles, not the APK: run them separately")
        export_launchers(args.out)
        return
    if args.apk is None:
        ap.error("the APK is needed (or --launchers)")
    if args.apk.suffix == ".apk":
        with zipfile.ZipFile(args.apk) as z:
            env = UnityPy.load(z.read("assets/bin/Data/data.unity3d"))
    else:
        env = UnityPy.load(str(args.apk))
    found = set()
    for obj in env.objects:
        if obj.type.name != "Sprite" or obj.peek_name() not in SPRITES or obj.peek_name() in found:
            continue
        sprite = obj.read()
        whole = sprite.image.convert("RGBA")
        # pad a tightly packed sprite back to its rect (textureRectOffset is from the rect's bottom left)
        w, h = round(sprite.m_Rect.width), round(sprite.m_Rect.height)
        if whole.size != (w, h):
            off = sprite.m_RD.textureRectOffset
            full = Image.new("RGBA", (w, h))
            full.paste(whole, (round(off.x), h - whole.height - round(off.y)))
            whole = full
        for name, cut in SPRITES[sprite.m_Name]:
            img = top_band(whole) if cut else whole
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
