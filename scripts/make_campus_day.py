#!/usr/bin/env python3
"""Export the campus walk's day pieces (docs/campus.md, "By day and through the year") from our exports of the game's sets.

The campus by day (the three.js port's item 29, the Unity walk's CampusDaylight) borrows two pieces of other sets: the
story's school yard set's sky dome (ppadv159_schoolyard, as Hana Sakeba's day has it) for the day's sky, and stage 33's
two dense cherry sprays (Sakura_L1 and Sakura_R1 with their blossom material, as the amphitheater has them) for spring's
trees. The Unity walk loads just those (the dome out of the set's bundle, the sprays' fbx bundle); the site's exports of
the whole set and stage are 13 MB and 21 MB (the user, 2026-12-30: export the small files instead). Each is copied out
of its export as it is: the nodes, their meshes, materials (with the Unity material in their extras, which the site's
shaders read) and textures, nothing changed.

Writes <out>/sky.glb (the dome, in the set's frame) and <out>/sakura.glb (the two sprays, each a node at the origin with
its mesh in its own frame) (the bucket's live/campus-day/: under live/, which the signer already serves;
docs/asset-server.md).

Usage:
  uv run python -I scripts/make_campus_day.py [--store ~/github/hasu-web-reader/public/assets] [--out <store>/live/campus-day]
"""

from __future__ import annotations

import argparse
import copy
import gzip
import sys
from pathlib import Path

import pygltflib

STORE = Path.home() / "github" / "hasu-web-reader" / "public" / "assets"
YARD = "3d/ppadv/ppadv159_schoolyard/ppadv159_schoolyard.glb"
STAGE_33 = "live/stage/3d_stage_33.glb"
SPRAYS = ("Sakura_L1", "Sakura_R1")


def load(path: Path) -> pygltflib.GLTF2:
    """A GLB of the store's (some are kept gzipped)."""
    data = path.read_bytes()
    if data[:2] == b"\x1f\x8b":
        data = gzip.decompress(data)
    return pygltflib.GLTF2.load_from_bytes(data)


def subset(src: pygltflib.GLTF2, nodes: list[tuple[int, bool]]) -> pygltflib.GLTF2:
    """
    A GLB of `src`'s nodes (index, whether to keep its own transform; else at the origin), each a root with its mesh, and
    everything their meshes use: accessors, materials, textures, images and samplers, each copied once.
    """
    blob = src.binary_blob()
    out = pygltflib.GLTF2(asset=pygltflib.Asset(generator="make_campus_day.py", version="2.0"))
    out.extensionsUsed = list(src.extensionsUsed or [])
    out.extensionsRequired = list(src.extensionsRequired or [])
    data = bytearray()
    done: dict[tuple[str, int], int] = {}

    def view(i: int) -> int:
        if ("view", i) in done:
            return done["view", i]
        v = src.bufferViews[i]
        if v.extensions:
            raise ValueError(f"bufferView {i} has extensions {list(v.extensions)} (compressed?): not copied as bytes")
        while len(data) % 4:
            data.append(0)
        start = v.byteOffset or 0
        out.bufferViews.append(pygltflib.BufferView(buffer=0, byteOffset=len(data), byteLength=v.byteLength,
                                                    byteStride=v.byteStride, target=v.target))
        data.extend(blob[start:start + v.byteLength])
        done["view", i] = len(out.bufferViews) - 1
        return done["view", i]

    def accessor(i: int) -> int:
        if ("accessor", i) in done:
            return done["accessor", i]
        a = copy.deepcopy(src.accessors[i])
        if a.sparse is not None:
            raise ValueError(f"accessor {i} is sparse")
        a.bufferView = view(a.bufferView)
        out.accessors.append(a)
        done["accessor", i] = len(out.accessors) - 1
        return done["accessor", i]

    def texture(i: int) -> int:
        if ("texture", i) in done:
            return done["texture", i]
        t = copy.deepcopy(src.textures[i])
        if t.sampler is not None:
            if ("sampler", t.sampler) not in done:
                out.samplers.append(copy.deepcopy(src.samplers[t.sampler]))
                done["sampler", t.sampler] = len(out.samplers) - 1
            t.sampler = done["sampler", t.sampler]
        sources = [t.extensions[k] for k in (t.extensions or {}) if "source" in t.extensions[k]]
        for s in sources + ([] if t.source is None else [None]):
            old = t.source if s is None else s["source"]
            if ("image", old) not in done:
                img = copy.deepcopy(src.images[old])
                img.bufferView = view(img.bufferView)
                out.images.append(img)
                done["image", old] = len(out.images) - 1
            if s is None:
                t.source = done["image", old]
            else:
                s["source"] = done["image", old]
        out.textures.append(t)
        done["texture", i] = len(out.textures) - 1
        return done["texture", i]

    def remap(value):
        """The texture indices in a material's own fields and extras (the Unity material's slots: an index, or {index})."""
        if isinstance(value, dict):
            return {k: (texture(v) if k == "index" and isinstance(v, int) else remap(v)) for k, v in value.items()}
        if isinstance(value, list):
            return [remap(v) for v in value]
        return value

    def material(i: int) -> int:
        if ("material", i) in done:
            return done["material", i]
        m = copy.deepcopy(src.materials[i])
        for field in ("pbrMetallicRoughness", "normalTexture", "occlusionTexture", "emissiveTexture"):
            part = getattr(m, field)
            if part is None:
                continue
            for tex in ("baseColorTexture", "metallicRoughnessTexture") if field == "pbrMetallicRoughness" else (None,):
                info = getattr(part, tex) if tex else part
                if info is not None:
                    info.index = texture(info.index)
        unity = (m.extras or {}).get("unity")
        if unity and "textures" in unity:
            # a stage export keeps {slot: texture index}, a story set's {slot: {index, scale, offset}}
            unity["textures"] = {k: (texture(v) if isinstance(v, int) else remap(v)) for k, v in unity["textures"].items()}
        out.materials.append(m)
        done["material", i] = len(out.materials) - 1
        return done["material", i]

    for i, keep in nodes:
        n = src.nodes[i]
        mesh = copy.deepcopy(src.meshes[n.mesh])
        for p in mesh.primitives:
            if p.targets:
                raise ValueError(f"{n.name}: morph targets aren't copied")
            p.attributes = pygltflib.Attributes(**{k: accessor(v) for k, v in p.attributes.__dict__.items() if v is not None})
            if p.indices is not None:
                p.indices = accessor(p.indices)
            if p.material is not None:
                p.material = material(p.material)
        out.meshes.append(mesh)
        node = pygltflib.Node(name=n.name, mesh=len(out.meshes) - 1, extras=n.extras)
        if keep:
            node.translation, node.rotation, node.scale, node.matrix = n.translation, n.rotation, n.scale, n.matrix
        out.nodes.append(node)
    out.scenes = [pygltflib.Scene(nodes=list(range(len(out.nodes))))]
    out.scene = 0
    out.buffers = [pygltflib.Buffer(byteLength=len(data))]
    out.set_binary_blob(bytes(data))
    return out


def parent_chain_identity(src: pygltflib.GLTF2, i: int) -> bool:
    """Whether a node and everything above it leave it where its mesh is (no moves, turns or scales)."""
    parents = {c: k for k, n in enumerate(src.nodes) for c in (n.children or [])}
    while i is not None:
        n = src.nodes[i]
        if n.matrix or any(abs(v) > 1e-6 for v in (n.translation or [])) or any(abs(v - 1) > 1e-6 for v in (n.scale or [])):
            return False
        r = n.rotation or [0, 0, 0, 1]
        if any(abs(v) > 1e-6 for v in r[:3]):
            return False
        i = parents.get(i)
    return True


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--store", type=Path, default=STORE)
    ap.add_argument("--out", type=Path)
    args = ap.parse_args()
    out = args.out or args.store / "live" / "campus-day"
    out.mkdir(parents=True, exist_ok=True)

    yard = load(args.store / YARD)
    domes = [i for i, n in enumerate(yard.nodes) if n.mesh is not None and any(
        p.material is not None and yard.materials[p.material].name.lower().endswith("skydome") for p in yard.meshes[n.mesh].primitives)]
    if len(domes) != 1:
        raise SystemExit(f"{YARD}: {len(domes)} sky domes")
    # (the dome in the set's own frame: none of its nodes move it, so its mesh alone is enough)
    if not parent_chain_identity(yard, domes[0]):
        raise SystemExit(f"{YARD}: the dome's nodes move it; keep their transform")
    subset(yard, [(domes[0], False)]).save_binary(out / "sky.glb")

    stage = load(args.store / STAGE_33)
    sprays = [next((i for i, n in enumerate(stage.nodes) if n.name == name and n.mesh is not None), None) for name in SPRAYS]
    if None in sprays:
        raise SystemExit(f"{STAGE_33}: no {SPRAYS}")
    subset(stage, [(i, False) for i in sprays]).save_binary(out / "sakura.glb")

    for f in ("sky.glb", "sakura.glb"):
        print(f"{out / f}: {(out / f).stat().st_size / 1e6:.2f} MB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
