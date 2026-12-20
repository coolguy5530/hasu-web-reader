#!/usr/bin/env python3
"""Export Project SEKAI's character and unit icons for the front page's Project SEKAI tab into pjsk/ui/.

The icons are built into the app, not on the asset CDN: they are sprites in the asset pack's serialized files
(UnityDataAssetPack.apk, assets/bin/Data/<guid>, range-read from apkpure's mirror with sekai-re's remotezip.py;
docs/pjsk-mv.md, "The game's camera rigs"). Each sprite is in its own file, found by name:

- chr_ts_<id>_g2.webp: the round character icon (128 px, the game's grey ring), ids 1-26 (gameCharacters). The g1
  variant is the same face at rest.
- unit_<unit>.webp: the unit's square icon (icon_unit_square_<ln|mmj|vbs|ws|25|vs>, 64 px), named by the master
  data's unit keys (light_sound, idol, street, theme_park, school_refusal, piapro).

Usage:
  uv run --group pjsk python -I scripts/export_pjsk_ui_icons.py \\
      --data ~/.cache/sekai-re/scratch/apkdata/pack/assets/bin/Data [--out ~/github/hasu-web-reader/public/assets/pjsk/ui]
"""

from __future__ import annotations

import argparse
import re
import warnings
from pathlib import Path

import UnityPy

UnityPy.config.FALLBACK_UNITY_VERSION = "2022.3.52f1"
warnings.filterwarnings("ignore")

DEFAULT_OUT = Path.home() / "github" / "hasu-web-reader" / "public" / "assets" / "pjsk" / "ui"
UNITS = {"ln": "light_sound", "mmj": "idol", "vbs": "street", "ws": "theme_park", "25": "school_refusal", "vs": "piapro"}
WANTED = re.compile(r"chr_ts_(\d+)_g2|icon_unit_square_(ln|mmj|vbs|ws|25|vs)")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", type=Path, required=True, help="the asset pack's assets/bin/Data")
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    written: set[str] = set()
    for f in sorted(args.data.iterdir()):
        if not f.is_file():
            continue
        blob = f.read_bytes()
        if b"chr_ts_" not in blob and b"icon_unit_square_" not in blob:
            continue
        # by path: a sprite's texture can sit in a sibling file, which UnityPy finds next to it
        for o in UnityPy.load(str(f)).objects:
            if o.type.name != "Sprite":
                continue
            sprite = o.read()
            m = WANTED.fullmatch(sprite.m_Name)
            if not m or (m[1] and not 1 <= int(m[1]) <= 26):
                continue
            name = f"chr_ts_{m[1]}_g2" if m[1] else f"unit_{UNITS[m[2]]}"
            if name in written:
                continue
            sprite.image.save(args.out / f"{name}.webp", "WEBP", quality=90, method=6)
            written.add(name)
    missing = [f"chr_ts_{i}_g2" for i in range(1, 27)] + [f"unit_{u}" for u in UNITS.values()]
    missing = [n for n in missing if n not in written]
    print(f"{args.out}: {len(written)} icons" + (f"; missing {', '.join(missing)}" if missing else ""))
    if missing:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
