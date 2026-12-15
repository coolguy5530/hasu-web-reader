#!/usr/bin/env python3
"""Export the Fes×LIVE foot shadow's texture: live/shadow/3d_texture_crossshadow.png.

FootShadowManipulator.CreateFootShadow (5.1.0 RVA 0x4FD78DC) loads `3d_prefab_crossshadow` for a Fes×LIVE
(InGameOption.schoolLive == Fes) and `3d_prefab_metaballshadow` for a With×MEETS. Both are Resources in the
client's built-in data (the APK's assets/bin/Data/data.unity3d, resources.assets), not in the asset bundles.
The metaball shadow is all shader (src/live/footShadow.ts); the cross shadow draws this texture (512×512,
white with the shape in alpha, clamp, bilinear, no mips) on two quads. src/live/footShadow.ts has the rest.

Usage (main checkout's uv environment; the APK is untrusted input, so `python -I`):
  uv run python -I scripts/export_live_shadow.py [--apk .inspect-tmp/llll-alfa/dl/<client>.apk] [--out public/assets/live]
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script dir off sys.path
from export_live_dmx import apk_env, find_main  # noqa: E402

TEXTURE = "3d_texture_crossshadow"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apk", type=Path, help="client APK or its data.unity3d (default: the first "
                    ".inspect-tmp/llll-alfa/dl/*.apk)")
    ap.add_argument("--out", type=Path, help="the live/ folder (default: the main checkout's public/assets/live)")
    a = ap.parse_args()
    main_dir = find_main(Path(__file__).resolve().parent)
    apk = a.apk or next(iter(sorted((main_dir / ".inspect-tmp" / "llll-alfa" / "dl").glob("*.apk"))), None)
    if apk is None:
        raise SystemExit("no client APK: pass --apk")
    env = apk_env(apk)
    tex = [o.read() for o in env.objects if o.type.name == "Texture2D" and o.peek_name() == TEXTURE]
    if len(tex) != 1:
        raise SystemExit(f"expected one {TEXTURE} in {apk}, found {len(tex)}")
    out = (a.out or main_dir / "public" / "assets" / "live") / "shadow" / f"{TEXTURE}.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    tex[0].image.save(out, optimize=True)
    print(f"{out} ({tex[0].m_Width}×{tex[0].m_Height})")


if __name__ == "__main__":
    main()
