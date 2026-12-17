#!/usr/bin/env python3
"""Export the story's still pictures (`[一枚絵口パク開始 <name>]`) from the raw game data for the reader.

Each still is a UI prefab bundle `<name>` (5.1.0: a root RectTransform with `Tecotec.StoryUILipSync`, and one child
`Image` drawing a Sprite whose Texture2D lives in a dependency bundle, usually `__<name>.png`).
`StoryTransitionWindow.OnePicturePrepareLipSync` instantiates it under the window's `OnePictureLipSync` node, the
centre of a 1920 x 1080 canvas rect over the 3D view. Every still the scripts use ships with empty `lipSyncs` and
`eyePatchs` lists (checked 2026-12-15), so despite the command's name nothing animates inside the picture.

Writes public/assets/story/stills/<name>.webp (the whole texture: each sprite covers its texture) and the prefab's
layout to data_cache/still_layouts.json: name -> {root: [w, h], image: {pos, size, pivot, anchorMin, anchorMax, scale},
texture: [w, h]}, in canvas units, merged across runs. It checks what the reader assumes: each Sprite is its whole
texture and the Image is Simple without preserveAspect (true of all 66, 2026-12-15).

Usage:
  uv run scripts/export_stills.py 104-2-1 [...] [--out public/assets/story/stills]
  uv run scripts/export_stills.py --from-scripts      # every still a story script names
"""

from __future__ import annotations

import argparse
import glob
import json
import re
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import unity_assets as UA  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_INDEX = ROOT / ".inspect-tmp" / "ios_index.jsonl"
DEFAULT_OUT = ROOT / "public" / "assets" / "story" / "stills"
LAYOUTS_PATH = ROOT / "data_cache" / "still_layouts.json"
SCRIPTS_GLOB = str(ROOT / "data-inspect" / "story_main_txt" / "story_main_*.txt")


def rect(rt) -> dict:
    return {
        "pos": [round(rt.m_AnchoredPosition.x, 3), round(rt.m_AnchoredPosition.y, 3)],
        "size": [round(rt.m_SizeDelta.x, 3), round(rt.m_SizeDelta.y, 3)],
        "pivot": [rt.m_Pivot.x, rt.m_Pivot.y],
        "anchorMin": [rt.m_AnchorMin.x, rt.m_AnchorMin.y],
        "anchorMax": [rt.m_AnchorMax.x, rt.m_AnchorMax.y],
        "scale": [rt.m_LocalScale.x, rt.m_LocalScale.y],
    }


def image_mode(raw: bytes) -> tuple[int, int]:
    """UnityEngine.UI.Image's m_Type and m_PreserveAspect. Player builds strip script type trees, so they're read from
    the serialized tail, whose layout is fixed (UGUI 1.0's Image): m_Type int, m_PreserveAspect, m_FillCenter (bools,
    4-aligned), m_FillMethod int, m_FillAmount float, m_FillClockwise (bool), m_FillOrigin int, m_UseSpriteMesh
    (bool), m_PixelsPerUnitMultiplier float: 36 bytes."""
    image_type, preserve = struct.unpack_from("<iI", raw, len(raw) - 36)
    return image_type, preserve


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("stills", nargs="*")
    ap.add_argument("--from-scripts", action="store_true", help="every still named by a story script")
    ap.add_argument("--index", default=str(DEFAULT_INDEX))
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    ap.add_argument("--quality", type=int, default=90, help="WebP quality (lossy)")
    args = ap.parse_args()
    names = list(args.stills)
    if args.from_scripts:
        for f in glob.glob(SCRIPTS_GLOB):
            # live commands only: a line starting `#` is a comment (build_scenarios skips it too)
            names += re.findall(r"^\s*\[一枚絵口パク開始\s+([^\]\s]+)", Path(f).read_text(encoding="utf-8-sig"), re.M)
    names = sorted(set(names))
    if not names:
        ap.error("give still names or --from-scripts")

    index = UA.BundleIndex(args.index)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    layouts = json.loads(LAYOUTS_PATH.read_text()) if LAYOUTS_PATH.exists() else {}
    failed = []
    for name in names:
        try:
            env, _ = index.load_closure(name)
            gos = {o.path_id: o.read() for o in env.objects if o.type.name == "GameObject"}
            rts = [o.read() for o in env.objects if o.type.name == "RectTransform"]
            root = next(rt for rt in rts if not rt.m_Father or not rt.m_Father.path_id)
            image_rt = next(rt for rt in rts if rt is not root and gos.get(rt.m_GameObject.path_id) and
                            gos[rt.m_GameObject.path_id].m_Name == "Image")
            # the Image is the MonoBehaviour on the "Image" GameObject (its m_GameObject PPtr, the first 12 bytes)
            image_go = image_rt.m_GameObject.path_id
            for o in env.objects:
                if o.type.name == "MonoBehaviour" and struct.unpack_from("<q", o.get_raw_data(), 4)[0] == image_go:
                    image_type, preserve = image_mode(o.get_raw_data())
                    if image_type != 0 or preserve:
                        raise ValueError(f"Image type {image_type}, preserveAspect {preserve}: not drawn as the reader does")
            textures = [o.read() for o in env.objects if o.type.name == "Texture2D"]
            if len(textures) != 1:
                raise ValueError(f"{len(textures)} textures in the closure")
            sprites = [o.read() for o in env.objects if o.type.name == "Sprite"]
            r = sprites[0].m_Rect if len(sprites) == 1 else None
            whole = (0, 0, textures[0].m_Width, textures[0].m_Height)
            if r is None or any(abs(v - w) > 0.5 for v, w in zip((r.x, r.y, r.width, r.height), whole)):
                raise ValueError("the sprite isn't its whole texture")  # (10-2's width is 2047.9999)
            img = textures[0].image
            img = img.convert("RGBA" if img.mode in ("RGBA", "LA") and img.getextrema()[-1][0] < 255 else "RGB")
            dest = out / f"{name}.webp"
            img.save(dest, "WEBP", quality=args.quality, method=4)
            layouts[name] = {"root": rect(root)["size"], "image": rect(image_rt), "texture": list(img.size)}
            print(f"{name}: {img.size[0]}x{img.size[1]} {img.mode}, root {layouts[name]['root']}, "
                  f"image {layouts[name]['image']['size']} at {layouts[name]['image']['pos']} -> {dest.name} ({dest.stat().st_size // 1024} KB)")
        except Exception as e:  # noqa: BLE001 - report and carry on with the rest
            failed.append(name)
            print(f"[FAIL] {name}: {e!r}")
    lines = [f"  {json.dumps(k)}: {json.dumps(v)}" for k, v in sorted(layouts.items())]
    LAYOUTS_PATH.write_text("{\n" + ",\n".join(lines) + "\n}\n")
    print(f"Wrote {len(names) - len(failed)} still(s); layouts in {LAYOUTS_PATH.relative_to(ROOT)}")
    if failed:
        print(f"[WARN] failed: {' '.join(failed)}")


if __name__ == "__main__":
    main()
