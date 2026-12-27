#!/usr/bin/env python3
"""Export the icons the card page shows (#156, docs/card-viewer.md) from the iOS bundles.

- skill/<id>.webp: every `icon_skill_<SkillIcon>` (CardSkillSeriesRecord.SkillIcon) in the bundles, the one copy the card
  pages, the gacha's card corner and School Idol Stage all draw (2026-12-26): each at its sprite's rect (they're tightly
  packed, a 320 × 320 rect around a 284 × 293 part), so it sits in the icon box as the game's does. The rhythm-game skills
  have no icon in the game's status view (RhythmGameCardStatusView has no Image for them). A file already there is kept,
  so re-export with --force after a change to how they're made.
- style/<1-4>.webp: `icon_style_type_0<n>` (CardDatasRecord.Style: Performer, Moodmaker, Cheerleader, Trickstar).
- mood/<1-3>.webp: `icon_mood_<n>` (CardDatasRecord.Mood: Happy, Neutral, Mellow).
- member/<chara>.webp: `icon_charasymbol_<chara>` (CardDetailPanel._charaSymboleIcon).
- face/<chara>.webp: `icon_face_sd_<chara:0000>_01`, the mini face CommonCharaIcon.UpdateIconMini shows
  (CharactersRecord.GetIconFaceSdAddress, 'icon_face_sd_{0:0000}_{1:00}' with CharaFaceType.Normal 1): the Training
  scene's カード一覧 member column (TrainingCharaIconListCell), for the collection and the petal coin exchange. 256 × 256,
  kept at full size (the column draws it at 153.6 units) and lossy like the skill icons.

Each Sprite at its own rect (see encode() for the sizes). Writes public/assets/gacha/icon/ (the bucket's gacha/icon/,
docs/asset-server.md).

Usage:
  uv run python -I scripts/export_card_icons.py [--force]
"""

from __future__ import annotations

import argparse
import io
import re
import sys
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_live_index import DATA  # noqa: E402
from unity_assets import BundleIndex, sprite_rgba  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
# this checkout's store (a worktree links the main checkout's folders into its own public/assets)
OUT = ROOT / "public" / "assets" / "gacha" / "icon"
INDEX = DATA / ".inspect-tmp" / "ios_index.jsonl"
# every member with a card (1011 Sachi has no icon_charasymbol in the bundles: the page's MemberSymbol falls back to her
# MemberBadge when the file isn't there)
MEMBERS = [1021, 1022, 1023, 1031, 1032, 1033, 1041, 1042, 1043, 1051, 1052]
MAX_SIDE = 144


def encode(img: Image.Image, keep_size: bool = False) -> io.BytesIO:
    """The small icons (style, mood, member: 80–120 px) lossless; the skill icons (320 × 320, drawn at 44 px on the card
    page and less in a live) scaled to MAX_SIDE and lossy, which takes them from about 25 KB to about 8 KB each."""
    buf = io.BytesIO()
    if keep_size:
        img.save(buf, "WEBP", quality=90, alpha_quality=100, method=6)
    elif max(img.size) <= MAX_SIDE:
        img.save(buf, "WEBP", lossless=True, method=6)
    else:
        k = MAX_SIDE / max(img.size)
        img.resize((round(img.width * k), round(img.height * k)), Image.LANCZOS).save(buf, "WEBP", quality=90, alpha_quality=100, method=6)
    return buf


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--force", action="store_true", help="write icons that already exist")
    args = ap.parse_args()

    index = BundleIndex(INDEX)
    wanted = {name: OUT / "skill" / f"{name.removeprefix('icon_skill_')}.webp" for name in index.by_container if re.fullmatch(r"icon_skill_\d+", name)}
    wanted |= {f"icon_style_type_{n:02d}": OUT / "style" / f"{n}.webp" for n in range(1, 5)}
    wanted |= {f"icon_mood_{n}": OUT / "mood" / f"{n}.webp" for n in range(1, 4)}
    wanted |= {f"icon_charasymbol_{c}": OUT / "member" / f"{c}.webp" for c in MEMBERS}
    wanted |= {f"icon_face_sd_{c:04d}_01": OUT / "face" / f"{c}.webp" for c in MEMBERS}
    missing, written, total = [], 0, 0
    for name, dest in sorted(wanted.items()):
        if dest.exists() and not args.force:
            total += dest.stat().st_size
            continue
        if index.record(name) is None:
            missing.append(name)
            continue
        env = index.load_env(name)
        sprite = next((d for o in env.objects if o.type.name == "Sprite" and (d := o.read()).m_Name == name), None)
        if sprite is None:
            missing.append(name)
            continue
        img = sprite_rgba(sprite) if name.startswith("icon_skill_") else sprite.image
        buf = encode(img, keep_size=name.startswith("icon_face_sd_"))
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(buf.getvalue())
        written += 1
        total += len(buf.getvalue())
    print(f"{written} written, {len(wanted) - len(missing)} icons, {total / 1e6:.1f} MB in {OUT}")
    if missing:
        print(f"[WARN] {len(missing)} not in the bundles: {' '.join(missing[:20])}{' …' if len(missing) > 20 else ''}")


if __name__ == "__main__":
    main()
