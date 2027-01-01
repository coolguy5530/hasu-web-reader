#!/usr/bin/env python3
"""School Idol Stage's Grade Challenge screen pictures (GradeChallengeSceneView, level52; docs/school-idol-stage.md):
  uv run --group data scripts/export_stage_challenge.py
Writes public/assets/live/idol-stage/challenge/: each season background in the data (image_grade_challenge_background_<BgImageId>,
lossy as the area maps are: it fills the screen) and each stage medallion's icon and frame (image_grade_challenge_stage_icon_<id>,
image_grade_challenge_stage_frame_<id>, lossless: small, with their edges' alpha).
"""
from __future__ import annotations

import json

from build_live_index import DATA
from build_stage_data import OUT as DATA_OUT
from card_details import ROOT
from glb_webp_textures import save_webp
from unity_assets import BundleIndex

OUT = ROOT / "public" / "assets" / "live" / "idol-stage" / "challenge"


def sprite(index: BundleIndex, name: str):
    env = index.load_env(name)
    s = next((o.read() for o in env.objects if o.type.name == "Sprite" and o.peek_name() == name), None)
    if s is None:
        raise SystemExit(f"no sprite {name}")
    return s.image


if __name__ == "__main__":
    index = BundleIndex(DATA / ".inspect-tmp" / "ios_index.jsonl")
    groups = json.loads((DATA_OUT / "stages" / "challenge.json").read_text())["groups"]
    OUT.mkdir(parents=True, exist_ok=True)
    for bg in sorted({g["bg"] for g in groups}):
        name = f"image_grade_challenge_background_{bg}"
        img = sprite(index, name)
        img.convert("RGB").save(OUT / f"{name}.webp", "WEBP", quality=80, method=6)
        print(name, img.size)
    for icon in sorted({s["icon"] for g in groups for s in g["stages"]}):
        for kind in ("icon", "frame"):
            name = f"image_grade_challenge_stage_{kind}_{icon}"
            img = sprite(index, name)
            save_webp(img, OUT / f"{name}.webp")
            print(name, img.size)
