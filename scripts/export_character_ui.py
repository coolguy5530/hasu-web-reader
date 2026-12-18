#!/usr/bin/env python3
"""Export the character viewer's game sprites (src/characters/cast.ts) from the raw game data as WebP.

Into live/ui/chara/:
  image_chara_face_<id><term>.webp   the member select cards: the 105th term's (050, the game's last roster), and for
                                     the 102nd term, who graduated, their 104th term's (040: their uniform art, the
                                     official site's member pictures; their 050 is graduation art)
  learning_member_name_<id>.webp     the name plates (the game has none for Maika and Aoi)
  image_unit_logo_<unit>.webp        the unit logos (101 Cerise Bouquet, 102 DOLLCHESTRA, 103 Mira-Cra Park!, 105 Edel Note)
  image_gacha_unit_logo_102.webp     DOLLCHESTRA's logo in white, as the game's gacha banners show it (its unit logo is
                                     black, lost on the front page's dark Members row; the other three read as they
                                     are). Scaled to 720 px wide, the unit logo's width (the sprite is 1710)

Each is one self-contained bundle holding a Sprite and its Texture2D; the Sprite's own rect is written (Sprite.image).

Usage:
  uv run scripts/export_character_ui.py [--out public/assets/live/ui/chara] [--only image_gacha_unit_logo_102 ...]
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import unity_assets as UA  # noqa: E402
from PIL import Image  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_INDEX = ROOT / ".inspect-tmp" / "ios_index.jsonl"
DEFAULT_OUT = ROOT / "public" / "assets" / "live" / "ui" / "chara"

MEMBERS = ["1021", "1022", "1023", "1031", "1032", "1033", "1041", "1042", "1043", "1051", "1052"]
# the 106th term's cards are under their masterdata ids (their costumes under 9012 and 9013)
CARDS = [f"image_chara_face_{c}{'040' if c.startswith('102') else '050'}" for c in MEMBERS + ["1054", "1055"]]
PLATES = [f"learning_member_name_{c}" for c in MEMBERS]
UNIT_LOGOS = [f"image_unit_logo_{u}" for u in ["101", "102", "103", "105"]]
# white logos (the gacha banners'), scaled to this width
LIGHT_LOGOS = {"image_gacha_unit_logo_102": 720}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--index", default=str(DEFAULT_INDEX))
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    ap.add_argument("--quality", type=int, default=90, help="WebP quality (lossy)")
    ap.add_argument("--only", nargs="*", help="just these sprites (names as written out, without .webp)")
    args = ap.parse_args()

    index = UA.BundleIndex(args.index)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    failed = []
    names = CARDS + PLATES + UNIT_LOGOS + list(LIGHT_LOGOS)
    for name in [n for n in names if not args.only or n in args.only]:
        try:
            env = index.load_env(name)
            sprite = next(o.read() for o in env.objects if o.type.name == "Sprite")
            img = sprite.image.convert("RGBA")
            if name in LIGHT_LOGOS and img.width > LIGHT_LOGOS[name]:
                w = LIGHT_LOGOS[name]
                img = img.resize((w, round(img.height * w / img.width)), Image.LANCZOS)
            dest = out / f"{name}.webp"
            img.save(dest, "WEBP", quality=args.quality, method=6)
            print(f"{name}: {img.size[0]}x{img.size[1]} -> {dest} ({dest.stat().st_size // 1024} KB)")
        except Exception as e:  # noqa: BLE001 - report and carry on with the rest
            failed.append(name)
            print(f"[FAIL] {name}: {e!r}")
    if failed:
        print(f"[WARN] failed: {' '.join(failed)}")
        sys.exit(1)


if __name__ == "__main__":
    main()
