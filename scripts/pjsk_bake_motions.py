#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["pygltflib>=1.16", "numpy>=1.26"]
# ///
"""Bake Hasu story motions onto PJSK models with Unity's humanoid retargeting (PJSK cast swap).

For each (PJSK model, Hasu motion) not baked yet, tools/unity-retarget (headless Unity 2022.3.62f2,
the version the Hasu bundles were built with) builds a humanoid Avatar for the model, plays the
motion's clips from the game's own bundle on it with Unity's IK on the clips' hand goals, and records
the PJSK bones; this script turns that into public/assets/pjsk/3d/motions/<model>/<motion>.glb (one
animation per clip, named like the Hasu clips, glTF axes), which the reader plays on the stand-in.

  uv run --script scripts/pjsk_bake_motions.py --parts 103-ep1-part1 [--models 05minori,06haruka] [--force]
  uv run --script scripts/pjsk_bake_motions.py --motions mot_00_01520 --models 05minori

Needs the Hasu iOS bundle index and bundles (.inspect-tmp/ios_index.jsonl, data-inspect/ios-full/, by
default from the main checkout) and a licensed Unity editor (--unity).
"""
import argparse
import json
import re
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from pygltflib import (
    ANIM_LINEAR, FLOAT, GLTF2, Accessor, Animation, AnimationChannel, AnimationChannelTarget,
    AnimationSampler, Asset, Buffer, BufferView, Node, Scene,
)

ROOT = Path(__file__).resolve().parent.parent
PROJECT = ROOT / "tools/unity-retarget"
OUT = ROOT / "public/assets/pjsk/3d/motions"
DEFAULT_UNITY = "/Applications/Unity/Unity.app/Contents/MacOS/Unity"


def main_checkout() -> Path:
    common = subprocess.run(["git", "rev-parse", "--git-common-dir"], cwd=ROOT, capture_output=True, text=True).stdout.strip()
    return (ROOT / common).resolve().parent


def preset_models() -> dict[str, str]:
    """Hasu character id -> PJSK model id, from src/castPresets.ts (the first preset)."""
    text = (ROOT / "src/castPresets.ts").read_text()
    presets = text.split("export const CAST_PRESETS", 1)[1]
    return dict(re.findall(r'"(\d+)":\s*"(\w+)"', presets.split("cast:", 1)[1].split("}", 1)[0]))


def part_motions_and_models(slug: str, cast: dict[str, str]) -> tuple[set[str], set[str]]:
    scenario = json.loads((ROOT / f"public/data/scenarios/{slug}.json").read_text())
    motions: set[str] = set()
    models: set[str] = set()

    def walk(o):
        if isinstance(o, dict):
            mid = o.get("motionId")
            if isinstance(mid, str) and mid.startswith("mot_"):
                motions.add(mid)
            cid = o.get("characterId")
            if cid is not None and str(cid) in cast:
                models.add(cast[str(cid)])
            for v in o.values():
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)

    walk(scenario["turns"])
    return motions, models


def bundle_paths(motions: set[str], index: Path, checkout: Path) -> dict[str, Path]:
    found: dict[str, Path] = {}
    with index.open() as f:
        for line in f:
            d = json.loads(line)
            for c in d.get("containers", []):
                if c in motions and c not in found:
                    p = Path(d["file"])
                    found[c] = p if p.is_absolute() else checkout / p
    return found


def skeleton_glb(model: str) -> str:
    """A skeleton-only copy of the model's GLB in the Unity project (glTFast chokes on its morph targets)."""
    src = ROOT / f"public/assets/pjsk/3d/model/{model}/{model}.glb"
    if not src.exists():
        subprocess.run(["gcloud", "storage", "cp", "-q", f"gs://hasu-web-reader-assets/pjsk/3d/model/{model}/{model}.glb", str(src)], check=True)
    dest = PROJECT / "Assets/Models" / f"{model}_skel.glb"
    dest.parent.mkdir(parents=True, exist_ok=True)
    if not dest.exists():
        g = GLTF2().load(str(src))
        for n in g.nodes:
            n.mesh = n.skin = n.weights = None
        g.meshes, g.skins, g.materials, g.textures, g.images, g.samplers, g.animations = [], [], [], [], [], [], []
        g.accessors, g.bufferViews, g.buffers = [], [], []
        g.set_binary_blob(b"")
        g.save_binary(str(dest))
    return f"Assets/Models/{model}_skel.glb"


def to_glb(baked: dict, dest: Path) -> None:
    """One animation per clip: each humanoid bone's rotation and the hip's position, Unity -> glTF axes."""
    bones: list[str] = baked["bones"]
    fps: float = baked["fps"]
    blob = bytearray()
    g = GLTF2(asset=Asset(generator="hasu-web-reader pjsk_bake_motions.py (Unity humanoid retargeting)"))
    g.nodes = [Node(name=b) for b in bones]
    g.scenes = [Scene(nodes=list(range(len(bones))))]
    g.scene = 0
    hip = bones.index("Hip")

    def add(arr: np.ndarray, kind: str) -> int:
        nonlocal blob
        data = arr.astype("<f4").tobytes()
        while len(blob) % 4:
            blob.append(0)
        g.bufferViews.append(BufferView(buffer=0, byteOffset=len(blob), byteLength=len(data)))
        blob += data
        acc = Accessor(bufferView=len(g.bufferViews) - 1, componentType=FLOAT, count=len(arr), type=kind)
        if kind == "SCALAR":
            acc.min, acc.max = [float(arr.min())], [float(arr.max())]
        g.accessors.append(acc)
        return len(g.accessors) - 1

    for name, c in baked["clips"].items():
        n = c["frames"]
        times = np.minimum(np.arange(n) / fps, c["length"])
        q = np.asarray(c["q"], dtype=np.float64).reshape(n, len(bones), 4)
        q[..., 1] *= -1  # Unity (left-handed, glTFast flips x) -> glTF: (x, -y, -z, w)
        q[..., 2] *= -1
        p = np.asarray(c["hip"], dtype=np.float64).reshape(n, 3)
        p[:, 0] *= -1  # (-x, y, z)
        t_acc = add(times, "SCALAR")
        anim = Animation(name=name, samplers=[], channels=[])
        for bi in range(len(bones)):
            anim.samplers.append(AnimationSampler(input=t_acc, output=add(q[:, bi, :], "VEC4"), interpolation=ANIM_LINEAR))
            anim.channels.append(AnimationChannel(sampler=len(anim.samplers) - 1, target=AnimationChannelTarget(node=bi, path="rotation")))
        anim.samplers.append(AnimationSampler(input=t_acc, output=add(p, "VEC3"), interpolation=ANIM_LINEAR))
        anim.channels.append(AnimationChannel(sampler=len(anim.samplers) - 1, target=AnimationChannelTarget(node=hip, path="translation")))
        g.animations.append(anim)

    g.buffers = [Buffer(byteLength=len(blob))]
    g.set_binary_blob(bytes(blob))
    dest.parent.mkdir(parents=True, exist_ok=True)
    g.save_binary(str(dest))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--parts", default="", help="comma-separated part slugs: their motions and stand-ins")
    ap.add_argument("--motions", default="", help="comma-separated motion ids")
    ap.add_argument("--models", default="", help="comma-separated PJSK model ids (default: the parts' stand-ins)")
    ap.add_argument("--force", action="store_true", help="re-bake pairs that already exist")
    ap.add_argument("--unity", default=DEFAULT_UNITY)
    ap.add_argument("--fps", type=float, default=30)
    checkout = main_checkout()
    ap.add_argument("--index", type=Path, default=checkout / ".inspect-tmp/ios_index.jsonl")
    args = ap.parse_args()

    cast = preset_models()
    motions = {m for m in args.motions.split(",") if m}
    models = {m for m in args.models.split(",") if m}
    for slug in filter(None, args.parts.split(",")):
        pm, pmodels = part_motions_and_models(slug, cast)
        motions |= pm
        if not args.models:
            models |= pmodels
    if not motions or not models:
        sys.exit("nothing to bake (give --parts, or --motions and --models)")

    todo = {(mo, mi) for mo in models for mi in motions if args.force or not (OUT / mo / f"{mi}.glb").exists()}
    if not todo:
        print(f"all {len(models) * len(motions)} pairs already baked")
        return
    need_models = sorted({mo for mo, _ in todo})
    need_motions = sorted({mi for _, mi in todo})
    bundles = bundle_paths(set(need_motions), args.index, checkout)
    missing = [m for m in need_motions if m not in bundles]
    if missing:
        print(f"no bundle for {len(missing)} motions: {' '.join(missing)}", file=sys.stderr)
    print(f"baking {len(todo)} pairs: {len(need_models)} models x {len(need_motions) - len(missing)} motions")

    with tempfile.TemporaryDirectory(prefix="pjsk-bake-") as tmp:
        tmpd = Path(tmp)
        jm = []
        for mi in need_motions:
            if mi not in bundles:
                continue
            raw = bundles[mi].read_bytes()
            i = raw.find(b"UnityFS")  # iOS bundles carry a 2-byte prefix (CLAUDE.md, Opening bundles)
            (tmpd / f"{mi}.bundle").write_bytes(raw[i:])
            jm.append({"id": mi, "bundle": str(tmpd / f"{mi}.bundle")})
        job = {"fps": args.fps, "out": str(tmpd / "out"), "models": [{"id": m, "glb": skeleton_glb(m)} for m in need_models], "motions": jm}
        (tmpd / "job.json").write_text(json.dumps(job))
        log = tmpd / "unity.log"
        r = subprocess.run(
            [args.unity, "-batchmode", "-nographics", "-projectPath", str(PROJECT), "-executeMethod", "RetargetBake.Run", "-quit", "-logFile", str(log)],
            env={**__import__("os").environ, "RB_JOB": str(tmpd / "job.json")},
        )
        lines = [l for l in log.read_text(errors="replace").splitlines() if "[RetargetBake]" in l or "error CS" in l]
        print("\n".join(lines[-20:]))
        if r.returncode != 0:
            shutil.copy(log, ROOT / ".inspect-tmp/unity-bake-failed.log")
            sys.exit(f"Unity exited {r.returncode} (log: .inspect-tmp/unity-bake-failed.log)")
        done = 0
        for mo, mi in sorted(todo):
            src = tmpd / "out" / mo / f"{mi}.json"
            if not src.exists():
                continue
            to_glb(json.loads(src.read_text()), OUT / mo / f"{mi}.glb")
            done += 1
        print(f"wrote {done} motion GLBs under {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
