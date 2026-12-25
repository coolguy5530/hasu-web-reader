#!/usr/bin/env python3
"""Export Project SEKAI's character and unit icons for the front page's Project SEKAI tab into pjsk/ui/.

The icons are built into the app, not on the asset CDN: they are sprites in the asset pack's serialized files
(UnityDataAssetPack.apk, assets/bin/Data/<guid>, range-read from apkpure's mirror with sekai-re's remotezip.py;
docs/pjsk-mv.md, "The game's camera rigs"). Each sprite is in its own file, found by name:

- chr_ts_<id>_g2.webp: the round character icon (128 px, the game's grey ring), ids 1-26 (gameCharacters). The g1
  variant is the same face at rest.
- unit_<unit>.webp: the unit's square icon (icon_unit_square_<ln|mmj|vbs|ws|25|vs>, 64 px), named by the master
  data's unit keys (light_sound, idol, street, theme_park, school_refusal, piapro).
- tab_<unit>_<on|off>.webp: the music select's unit tabs (MusicSelectUnitTab: icon_tab_unit_<ln|mj|vb|ws|25|vs>_<on|off>,
  112 px; white when off, in the unit's colour when on), and jacket_empty.webp, the grid's empty jacket (jacket_empty_s,
  240 px). These are packed in the CommonAtlas SpriteAtlas, so they're cut from its texture by each sprite's render
  data (the atlas file is found by name).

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
    atlas_candidates: list[Path] = []  # the files naming the unit tab sprites, for atlas_sprites
    for f in sorted(args.data.iterdir()):
        if not f.is_file():
            continue
        blob = f.read_bytes()
        if b"icon_tab_unit_ln_on" in blob:
            atlas_candidates.append(f)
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
    written |= atlas_sprites(args.data, atlas_candidates, args.out)
    missing = [f"chr_ts_{i}_g2" for i in range(1, 27)] + [f"unit_{u}" for u in UNITS.values()]
    missing += [f"tab_{u}_{s}" for u in UNITS.values() for s in ("on", "off")] + ["jacket_empty"]
    missing = [n for n in missing if n not in written]
    print(f"{args.out}: {len(written)} icons" + (f"; missing {', '.join(missing)}" if missing else ""))
    if missing:
        raise SystemExit(1)


TAB_UNITS = {"ln": "light_sound", "mj": "idol", "vb": "street", "ws": "theme_park", "25": "school_refusal", "vs": "piapro"}
ATLAS_WANTED = re.compile(r"icon_tab_unit_(ln|mj|vb|ws|25|vs)_(on|off)|jacket_empty_s")


def atlas_sprites(data: Path, candidates: list[Path], out: Path) -> set[str]:
    """The CommonAtlas sprites (ATLAS_WANTED), cut from the atlas texture by the SpriteAtlas's render data; `candidates`
    are the files that name them (main's scan), one of which is the atlas."""
    for f in candidates:
        first = UnityPy.load(str(f))
        if any(o.type.name == "SpriteAtlas" and o.read().m_Name == "CommonAtlas" for o in first.objects):
            break
    else:
        return set()
    sf = next(iter(first.files.values()))
    env = UnityPy.load(str(f), *[str(data / e.path) for e in sf.externals if (data / e.path).exists()])
    files = {Path(k).name: v for k, v in env.files.items()}
    own = files[f.name]

    def deref(ptr):
        fid, pid = ptr["m_FileID"], ptr["m_PathID"]
        target = own if fid == 0 else files.get(Path(own.externals[fid - 1].path).name)
        return target.objects.get(pid) if target else None

    atlas = next(o for o in env.objects if o.type.name == "SpriteAtlas").read_typetree()
    images, written = {}, set()
    for i, name in enumerate(atlas["m_PackedSpriteNamesToIndex"]):
        m = ATLAS_WANTED.fullmatch(name)
        if not m:
            continue
        sprite = deref(atlas["m_PackedSprites"][i])
        key = sprite.read_typetree()["m_RenderDataKey"] if sprite else None
        rd = next((v for k, v in atlas["m_RenderDataMap"] if k == key), None)
        tex = deref(rd["texture"]) if rd else None
        if tex is None:
            continue
        if tex.path_id not in images:
            images[tex.path_id] = tex.read().image
        img, r = images[tex.path_id], rd["textureRect"]
        x, y, w, h = r["x"], r["y"], r["width"], r["height"]
        crop = img.crop((round(x), round(img.height - y - h), round(x + w), round(img.height - y)))
        if (rd["settingsRaw"] >> 2) & 0xF:  # packed rotated or flipped: none of these are (2026-12-21)
            raise SystemExit(f"{name}: packed rotated, not handled")
        out_name = f"tab_{TAB_UNITS[m[1]]}_{m[2]}" if m[1] else "jacket_empty"
        crop.save(out / f"{out_name}.webp", "WEBP", quality=90, method=6)
        written.add(out_name)
    return written


if __name__ == "__main__":
    main()
