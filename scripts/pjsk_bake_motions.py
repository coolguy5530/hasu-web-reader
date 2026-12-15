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
import os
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
BUCKET = os.environ.get("HASU_ASSET_BUCKET", "gs://hasu-archive-assets")
OUT = ROOT / "public/assets/pjsk/3d/motions"
DEFAULT_UNITY = "/Applications/Unity/Unity.app/Contents/MacOS/Unity"
# bump when the bake changes; pairs baked by an older one are baked again (<model>/bake.json)
#   2: the PJSK Avatars split limb roll like the game's Avatars (upperArmTwist 1, lowerArmTwist 0)
BAKE_VERSION = 2


def main_checkout() -> Path:
    common = subprocess.run(["git", "rev-parse", "--git-common-dir"], cwd=ROOT, capture_output=True, text=True).stdout.strip()
    return (ROOT / common).resolve().parent


def preset_models() -> dict[str, str]:
    """Hasu character id -> PJSK model id, from src/castPresets.ts (the first preset)."""
    text = (ROOT / "src/castPresets.ts").read_text()
    presets = text.split("export const CAST_PRESETS", 1)[1]
    return dict(re.findall(r'"(\d+)":\s*"(\w+)"', presets.split("cast:", 1)[1].split("}", 1)[0]))


def part_item_rigs(slug: str, cast: dict[str, str]) -> set[tuple[str, str]]:
    """(Hasu costume id, PJSK model) for every stand-in that holds a hand prop in the part."""
    scenario = json.loads((ROOT / f"public/data/scenarios/{slug}.json").read_text())
    out: set[tuple[str, str]] = set()

    def visit(c):
        if isinstance(c, dict) and c.get("items") and str(c.get("characterId")) in cast and c.get("costumeId"):
            out.add((c["costumeId"], cast[str(c["characterId"])]))

    for t in scenario["turns"]:
        for c in t["stateBefore"]["characters"].values():
            visit(c)
        for e in t["intraEvents"]:
            visit(e.get("characterState"))
    return out


def rig_of_costume(costume: str, index: Path, checkout: Path) -> tuple[str, Path] | None:
    """The costume's body rig prefix (its `<Rig>_Hips` node, e.g. KahDeA) and the body FBX bundle that
    holds the game's humanoid Avatar for it (one of the costume prefab bundle's dependencies)."""
    glb = ROOT / f"public/assets/3d/costume/{costume}/{costume}.glb"
    if not glb.exists():
        return None
    data = glb.read_bytes()
    nodes = json.loads(data[20 : 20 + struct.unpack("<I", data[12:16])[0]])["nodes"]
    hips = [n["name"] for n in nodes if n.get("name", "").endswith("_Hips") and "_Face" not in n.get("name", "")]
    if not hips:
        return None
    prefix = hips[0][: -len("_Hips")]
    by_cab: dict[str, dict] = {}
    prefab = None
    with index.open() as f:
        for line in f:
            d = json.loads(line)
            for cab in d.get("cabs", []):
                by_cab[cab.lower()] = d
            if costume in d.get("containers", []):
                prefab = d
    if not prefab:
        return None
    for dep in prefab.get("deps", []):
        d = by_cab.get(dep.lower())
        if d and d.get("types", {}).get("Avatar") and any(c.endswith(".fbx") and "_face" not in c.lower() for c in d.get("containers", [])):
            p = Path(d["file"])
            return prefix, (p if p.is_absolute() else checkout / p)
    return None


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
        subprocess.run(["gcloud", "storage", "cp", "-q", f"{BUCKET}/pjsk/3d/model/{model}/{model}.glb", str(src)], check=True)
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


def bake_hands(pairs: set[tuple[str, str]], unity: str, index: Path, checkout: Path, force: bool) -> None:
    """hands.json per stand-in: Unity's hand-frame relation Q to each Hasu rig that hands it a prop."""
    jobs: dict[str, tuple[Path, set[str]]] = {}
    for costume, model in pairs:
        r = rig_of_costume(costume, index, checkout)
        if not r:
            print(f"no rig/Avatar bundle found for {costume}", file=sys.stderr)
            continue
        rig, bundle = r
        have = OUT / model / "hands.json"
        if not force and have.exists() and rig in json.loads(have.read_text()):
            continue
        jobs.setdefault(rig, (bundle, set()))[1].add(model)
    if not jobs:
        return
    models = sorted({m for _, ms in jobs.values() for m in ms})
    with tempfile.TemporaryDirectory(prefix="pjsk-hands-") as tmp:
        tmpd = Path(tmp)
        rigs = []
        for rig, (bundle, _) in jobs.items():
            raw = bundle.read_bytes()
            (tmpd / f"{rig}.bundle").write_bytes(raw[raw.find(b"UnityFS"):])
            rigs.append({"id": rig, "bundle": str(tmpd / f"{rig}.bundle")})
        job = {"out": str(tmpd / "out"), "models": [{"id": m, "glb": skeleton_glb(m)} for m in models], "motions": [], "rigs": rigs}
        (tmpd / "job.json").write_text(json.dumps(job))
        log = tmpd / "unity.log"
        r = subprocess.run(
            [unity, "-batchmode", "-nographics", "-projectPath", str(PROJECT), "-executeMethod", "RetargetBake.HandFrames", "-quit", "-logFile", str(log)],
            env={**__import__("os").environ, "RB_JOB": str(tmpd / "job.json")},
        )
        if r.returncode != 0:
            shutil.copy(log, ROOT / ".inspect-tmp/unity-hands-failed.log")
            sys.exit(f"Unity (HandFrames) exited {r.returncode} (log: .inspect-tmp/unity-hands-failed.log)")
        result = json.loads((tmpd / "out/hands.json").read_text())
    for rig, (_, ms) in jobs.items():
        for m in ms:
            q = result[rig][m]
            dest = OUT / m / "hands.json"
            cur = json.loads(dest.read_text()) if dest.exists() else {}
            # Unity -> glTF axes, as the motion GLBs: (x, -y, -z, w)
            cur[rig] = {h: [q[h][0], -q[h][1], -q[h][2], q[h][3]] for h in ("LeftHand", "RightHand")}
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(json.dumps(cur, indent=1) + "\n")
            print(f"hands: {rig} -> {m}")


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
    pairs: set[tuple[str, str]] = set()
    for slug in filter(None, args.parts.split(",")):
        pairs |= part_item_rigs(slug, cast)
    if pairs:
        bake_hands(pairs, args.unity, args.index, checkout, args.force)

    def baked_version(mo: str) -> dict[str, int]:
        f = OUT / mo / "bake.json"
        return json.loads(f.read_text()) if f.exists() else {}

    versions = {mo: baked_version(mo) for mo in models}
    todo = {
        (mo, mi)
        for mo in models
        for mi in motions
        if args.force or not (OUT / mo / f"{mi}.glb").exists() or versions[mo].get(mi) != BAKE_VERSION
    }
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
            versions.setdefault(mo, baked_version(mo))[mi] = BAKE_VERSION
            done += 1
        for mo, v in versions.items():
            if v:
                (OUT / mo / "bake.json").write_text(json.dumps(v, indent=0, sort_keys=True) + "\n")
        print(f"wrote {done} motion GLBs under {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
