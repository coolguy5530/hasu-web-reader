#!/usr/bin/env python3
"""Export the PJSK models' humanoid Avatars as JSON for the live viewer's muscle solver (src/live/humanoid.ts).

PJSK Avatars are Generic, so Unity builds a humanoid one per model (tools/unity-retarget, `RetargetBake.BuildModel`:
AvatarBuilder on a skeleton-only copy of the GLB, since glTFast fails on its morph targets; the Hasu -> PJSK bone map;
the game Avatars' twist settings) and saves them into one asset bundle (`LiveBake.ExportAvatars`, with the bone
rotations HumanPoseHandler gives for a few test poses). This writes the skeletons, runs Unity, and reads the bundle into
pjsk/3d/model/<id>/<id>_avatar.json in export_live_avatar.py's format plus `armStretch`, so a stand-in solves the
stream's muscles on its own Avatar as the game's HumanPoseHandler would (src/live/pjskHumanoid.ts).

Usage (main checkout's uv environment; needs Unity 2022.3.62f2 with a license, see docs/pjsk-cast-swap.md):
  uv run --project <main checkout> --with pygltflib python -I scripts/export_pjsk_avatars.py public/assets/pjsk/3d/model \
      [--models 07airi,11akito] [--unity <editor binary>] [--bundle <existing pjsk_avatars bundle: skip Unity>]
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

import UnityPy

sys.path.insert(0, str(Path(__file__).resolve().parent))  # run with python -I
from export_live_avatar import UA, avatar_json  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PROJECT = ROOT / "tools/unity-retarget"
DEFAULT_UNITY = "/Applications/Unity/Unity.app/Contents/MacOS/Unity"


def skeleton_glb(src: Path, model: str) -> str:
    """A skeleton-only copy of the model's GLB in the Unity project (as scripts/pjsk_bake_motions.py makes them)."""
    from pygltflib import GLTF2

    dest = PROJECT / "Assets/Models" / f"{model}_skel.glb"
    dest.parent.mkdir(parents=True, exist_ok=True)
    g = GLTF2().load(str(src))
    for n in g.nodes:
        n.mesh = n.skin = n.weights = None
    g.meshes, g.skins, g.materials, g.textures, g.images, g.samplers, g.animations = [], [], [], [], [], [], []
    g.accessors, g.bufferViews, g.buffers = [], [], []
    g.set_binary_blob(b"")
    g.save_binary(str(dest))
    return f"Assets/Models/{model}_skel.glb"


def build_bundle(out: Path, models: list[str], unity: str, work: Path) -> Path:
    job = {"models": [{"id": m, "glb": skeleton_glb(out / m / f"{m}.glb", m)} for m in models], "out": str(work)}
    job_path = work / "job.json"
    job_path.write_text(json.dumps(job))
    log = work / "unity.log"
    r = subprocess.run([unity, "-batchmode", "-nographics", "-projectPath", str(PROJECT), "-executeMethod",
                        "LiveBake.ExportAvatars", "-quit", "-logFile", str(log)], env={**os.environ, "RB_JOB": str(job_path)})
    if r.returncode != 0 or not (work / "pjsk_avatars").exists():
        raise SystemExit(f"Unity failed (exit {r.returncode}); see {log}")
    return work / "pjsk_avatars"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("out", type=Path, help="pjsk/3d/model directory (one folder per model with its GLB)")
    ap.add_argument("--models", help="comma-separated model ids (default: every folder in out)")
    ap.add_argument("--unity", default=DEFAULT_UNITY)
    ap.add_argument("--bundle", type=Path, help="an existing pjsk_avatars bundle (skip Unity)")
    a = ap.parse_args()
    models = a.models.split(",") if a.models else sorted(p.name for p in a.out.iterdir() if (p / f"{p.name}.glb").exists())
    with tempfile.TemporaryDirectory() as tmp:
        bundle = a.bundle or build_bundle(a.out, models, a.unity, Path(tmp))
        env = UnityPy.load(str(bundle))
        n = 0
        for obj in env.objects:
            if obj.type.name != "Avatar":
                continue
            tt = obj.read_typetree()
            model = tt["m_Name"].removesuffix("Avatar")
            if model not in models:
                continue
            data = avatar_json(UA.Avatar(tt), costume=model, model=model)
            # the soft reach of Unity's hand IK (src/live/handIk.ts)
            data["armStretch"] = round(float(tt["m_Avatar"]["m_Human"]["data"]["m_ArmStretch"]), 6)
            path = a.out / model / f"{model}_avatar.json"
            path.write_text(json.dumps(data, separators=(",", ":")))
            driven = sum(m is not None for m in data["muscles"])
            print(f"{model}: {len(data['nodes'])} human nodes, scale {data['scale']:.4f}, {driven}/95 muscles -> {path}")
            n += 1
    print(f"{n} avatars")


if __name__ == "__main__":
    main()
