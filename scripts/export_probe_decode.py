#!/usr/bin/env python3
"""Write how each venue's reflection-probe cubemaps decode, for venue GLBs exported before their probes carried it.

URP reads a probe's cubemap with DecodeHDREnvironment: rgb × x × lerp(1, a, w), unity_SpecCube0_HDR's x and w set
from the cubemap's m_LightmapFormat (TextureUsageMode; export_live_stage.py cube_decode): the baked "reflectionHDR"
probes are RGBM (5, 1), the generated skybox reflections double-LDR (2, 0). Since 2026-12-15 export_live_stage.py
writes it on each probe ("decode"); this table covers the GLBs in the bucket from before, by stage and cubemap name
(the name the GLB's probe or skyboxReflection "cubemap" has).

Writes <out>/probe-decode.json: {"format": "live-probe-decode/1", "stages": {stage: {cubemap: [x, w]}}} (only cubemaps
that don't read as stored).

Usage (main checkout's uv environment):
  uv run python -I scripts/export_probe_decode.py --out public/assets/live/stage
The dump is untrusted input: always run with `python -I`.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script dir off sys.path
import unity_assets as UA  # noqa: E402
from export_live_costume import load_closure, try_deref  # noqa: E402
from export_live_stage import cube_decode  # noqa: E402

SCENES = "Assets/school-resources/AssetBundles/Live/3d/Scenes/"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", type=Path, required=True, help="where probe-decode.json goes (live/stage/)")
    a = ap.parse_args()
    here = Path(__file__).resolve().parent
    for p in [here.parent, *here.parents]:
        if (p / ".inspect-tmp" / "ios_index.jsonl").exists():
            index = UA.BundleIndex(p / ".inspect-tmp" / "ios_index.jsonl")
            break
    else:
        raise SystemExit("no .inspect-tmp/ios_index.jsonl in this checkout or its parents")
    out = {"format": "live-probe-decode/1", "stages": {}}
    for container in sorted(c for c in index.by_container if c.startswith(SCENES) and c.endswith(".unity")):
        stage = container[len(SCENES):-len(".unity")]
        try:
            env, scene, _, _ = load_closure(index, container)
        except Exception as e:  # noqa: BLE001
            print(f"  {stage}: {e}, skipped")
            continue
        found = {}
        for o in scene:
            if o.type.name == "ReflectionProbe":
                tt = o.read_typetree()
                cube = try_deref(o.read().m_CustomBakedTexture if tt.get("m_Mode") == 2 else o.read().m_BakedTexture)
                if cube is not None:
                    found[cube.read().m_Name] = cube_decode(cube)
            elif o.type.name == "RenderSettings":
                tt = o.read_typetree()
                field = "m_CustomReflection" if tt.get("m_DefaultReflectionMode") == 1 else "m_GeneratedSkyboxReflection"
                ref = getattr(o.read(), field, None)
                cube = try_deref(ref) if ref is not None and ref.m_PathID else None
                if cube is not None:
                    found[cube.read().m_Name or field] = cube_decode(cube)
        found = {k: v for k, v in found.items() if v != [1.0, 0.0]}
        if found:
            out["stages"][stage] = found
            print(f"  {stage}: {found}")
    a.out.mkdir(parents=True, exist_ok=True)
    path = a.out / "probe-decode.json"
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    print(f"wrote {path}: {len(out['stages'])} stages")


if __name__ == "__main__":
    main()
