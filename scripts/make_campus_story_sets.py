#!/usr/bin/env python3
"""The story's courtyard and gate sets as the campus walk lays them: each set's files without the pieces the walk never
draws, for the walk's own folder `3d/ppadv-campus/` (the story reader keeps `3d/ppadv/`; docs/campus.md, "The story
ground").

    uv run scripts/make_campus_story_sets.py --src <store>/3d/ppadv --out <dir>/3d/ppadv-campus [ids ...]

The two sets model the same school front, each in detail where its story's scenes are set and roughly beyond (the gate
set has its own copy of the school, the courtyard set's grass runs on under the whole gate road), so the walk hides each
one's copy of what the other has (`FRAMES`' `hide` in src/campus/storyGroundLook.ts) and never shows a gate set's sky or
the night courtyard's (its own sky is the courtyard's by day and evening). Those pieces were 59% of a gate set's
triangles and about 40% of its download (2026-12-30, #860's follow-up). Their ground pieces stay whole: the walk cuts
them where they lie on each other at run time.

Each of a set's files is trimmed the same way: `<id>.glb` (WebP), `<id>_astc.glb`, and the phones' pairs
(export_astc_split.py): `<id>_astc_lo.glb` and `<id>_astc_lo256.glb` lose the pieces like the others, and their
`_astc_mip0.glb` / `_astc_top256.glb` keep only the entries of the images still there, renumbered to the trimmed lo GLB's
(the entries name the lo GLB's images by index). Nodes under a hidden path are dropped with everything only they used:
meshes, materials, textures (the materials name theirs in `extras.unity.textures`, not glTF's own slots), images,
samplers, accessors, buffer views. What stays is byte for byte the source's. The GLBs are written plain: the uploader
Brotli-encodes them (scripts/upload_assets_gcs.sh).
"""

from __future__ import annotations

import argparse
import gzip
from pathlib import Path

import pygltflib as G

# the walk's hidden pieces (paths under the prefab's root, `Sc_ppadv000_<set>`): FRAMES' hide, and the skies it never shows
GATE = ["shcool", "watari", "lamp", "trees/tree", "trees/tree_far", "sky"]
HIDDEN = {
    "ppadv139_courtyard": ["trees/tree_big"],
    "ppadv153_courtyard_evening": ["trees/tree_big"],
    "ppadv157_courtyard_snow": ["trees/tree_big"],
    "ppadv154_courtyard_night": ["trees/tree_big", "sky"],  # (only laid at Night, when no courtyard's sky is up)
    "ppadv164_schoolgate_spring": GATE,
    "ppadv165_schoolgate_normal": GATE,
    "ppadv166_schoolgate_snow_night": GATE,
}
SCENES = [".glb", "_astc.glb", "_astc_lo.glb", "_astc_lo256.glb"]
# each lo GLB's file of left-out levels
TOPS = {"_astc_lo.glb": "_astc_mip0.glb", "_astc_lo256.glb": "_astc_top256.glb"}
ATTRIBUTES = set(vars(G.Attributes()))


def load(path: Path) -> G.GLTF2:
    data = path.read_bytes()
    if data[:2] == b"\x1f\x8b":  # (the store keeps some sets' WebP GLB gzipped)
        data = gzip.decompress(data)
    return G.GLTF2.load_from_bytes(data)


def relative(names: list[str]) -> str:
    """A node's path under the prefab's root: without the scene's wrapper (the set's id) and `Sc_…`."""
    i = next((k + 1 for k, n in enumerate(names) if n.startswith("Sc_")), 0)
    return "/".join(names[i:])


def hidden(path: str, prefixes: list[str]) -> bool:
    return any(path == p or path.startswith(p + "/") for p in prefixes)


def texture_refs(m: G.Material) -> list[dict | G.TextureInfo]:
    """A material's texture references: its Unity textures (extras) and glTF's own slots."""
    refs: list = list(((m.extras or {}).get("unity") or {}).get("textures", {}).values())
    pbr = m.pbrMetallicRoughness
    for t in (pbr.baseColorTexture, pbr.metallicRoughnessTexture) if pbr else ():
        if t is not None:
            refs.append(t)
    refs += [t for t in (m.normalTexture, m.occlusionTexture, m.emissiveTexture) if t is not None]
    assert not m.extensions, f"{m.name}: material extensions {list(m.extensions)}"
    return refs


def ref_index(r) -> int:
    return r["index"] if isinstance(r, dict) else r.index


def set_ref_index(r, i: int) -> None:
    if isinstance(r, dict):
        r["index"] = i
    else:
        r.index = i


def image_of(t: G.Texture) -> int | None:
    for ext in (t.extensions or {}).values():
        if "source" in ext:
            return ext["source"]
    return t.source


def set_image(t: G.Texture, i: int) -> None:
    for ext in (t.extensions or {}).values():
        if "source" in ext:
            ext["source"] = i
    if t.source is not None:
        t.source = i


def renumber(used) -> dict[int, int]:
    return {old: new for new, old in enumerate(sorted(used))}


def rebuild(g: G.GLTF2, views: list[int], blob: bytes) -> dict[int, int]:
    """Only the buffer views `views` (old indices), packed in order, 16-byte aligned; -> old -> new."""
    out, new_views = bytearray(), []
    vmap = renumber(views)
    for v in sorted(views):
        bv = g.bufferViews[v]
        start = bv.byteOffset or 0
        while len(out) % 16:
            out.append(0)
        new_views.append(G.BufferView(buffer=0, byteOffset=len(out), byteLength=bv.byteLength, byteStride=bv.byteStride,
                                      target=bv.target, name=bv.name, extras=bv.extras, extensions=bv.extensions))
        out += blob[start:start + bv.byteLength]
    g.bufferViews = new_views
    g.buffers = [G.Buffer(byteLength=len(out))]
    g.set_binary_blob(bytes(out))
    return vmap


def trim(g: G.GLTF2, prefixes: list[str]) -> tuple[dict[int, int], int]:
    """Drop the nodes under `prefixes` and what only they used; -> (old image -> new image, nodes dropped)."""
    blob = g.binary_blob()
    keep: set[int] = set()

    def walk(i: int, names: list[str]) -> None:
        n = g.nodes[i]
        path = names + [n.name or ""]
        if hidden(relative(path), prefixes):
            return
        keep.add(i)
        for c in n.children or []:
            walk(c, path)

    for s in g.scenes:
        for r in s.nodes:
            walk(r, [])
    # (each hidden path one node, as the walk's pieceAt finds it: a renamed piece or a typo fails here, not silently)
    tops = [p for p in node_paths(g) if p in prefixes]
    for prefix in prefixes:
        assert tops.count(prefix) == 1, f"{prefix}: {tops.count(prefix)} nodes on that path (want 1)"
    assert not g.skins and not g.animations and not g.cameras, "a set with skins, animations or cameras"
    nmap = renumber(keep)
    meshes = renumber({g.nodes[i].mesh for i in keep if g.nodes[i].mesh is not None})
    prims = [p for m in sorted(meshes) for p in g.meshes[m].primitives]
    materials = renumber({p.material for p in prims if p.material is not None})
    textures = renumber({ref_index(r) for m in sorted(materials) for r in texture_refs(g.materials[m])})
    images = renumber({image_of(g.textures[t]) for t in textures} - {None})
    samplers = renumber({g.textures[t].sampler for t in textures} - {None})
    accessors: set[int] = set()
    for p in prims:
        attrs = {k: v for k, v in vars(p.attributes).items() if v is not None}
        assert set(attrs) <= ATTRIBUTES, f"attributes pygltflib doesn't keep: {set(attrs) - ATTRIBUTES}"
        accessors |= set(attrs.values()) | ({p.indices} if p.indices is not None else set())
        assert not p.targets, "morph targets"
    amap = renumber(accessors)
    views = {g.accessors[a].bufferView for a in amap if g.accessors[a].bufferView is not None}
    views |= {g.images[i].bufferView for i in images if g.images[i].bufferView is not None}
    assert all(g.accessors[a].sparse is None for a in amap), "sparse accessors"

    vmap = rebuild(g, sorted(views), blob)
    g.accessors = [g.accessors[a] for a in sorted(amap)]
    for a in g.accessors:
        if a.bufferView is not None:
            a.bufferView = vmap[a.bufferView]
    g.images = [g.images[i] for i in sorted(images)]
    for im in g.images:
        if im.bufferView is not None:
            im.bufferView = vmap[im.bufferView]
    g.samplers = [g.samplers[s] for s in sorted(samplers)]
    g.textures = [g.textures[t] for t in sorted(textures)]
    for t in g.textures:
        set_image(t, images[image_of(t)])
        if t.sampler is not None:
            t.sampler = samplers[t.sampler]
    g.materials = [g.materials[m] for m in sorted(materials)]
    for m in g.materials:
        for r in texture_refs(m):
            set_ref_index(r, textures[ref_index(r)])
    g.meshes = [g.meshes[m] for m in sorted(meshes)]
    for m in g.meshes:
        for p in m.primitives:
            for k, v in vars(p.attributes).items():
                if v is not None:
                    setattr(p.attributes, k, amap[v])
            if p.indices is not None:
                p.indices = amap[p.indices]
            if p.material is not None:
                p.material = materials[p.material]
    dropped = len(g.nodes) - len(nmap)
    g.nodes = [g.nodes[i] for i in sorted(nmap)]
    for n in g.nodes:
        n.children = [nmap[c] for c in n.children or [] if c in nmap]
        if n.mesh is not None:
            n.mesh = meshes[n.mesh]
    for s in g.scenes:
        s.nodes = [nmap[r] for r in s.nodes if r in nmap]
    return images, dropped


def trim_top(top: G.GLTF2, images: dict[int, int]) -> int:
    """A lo GLB's file of left-out levels with only the entries of the images kept, renumbered; -> entries kept."""
    blob = top.binary_blob()
    entries = [dict(e) for e in top.extras["mip0"] if e["image"] in images]
    views = sorted({v for e in entries for v in (e.get("bufferViews") or [e["bufferView"]])})
    vmap = rebuild(top, views, blob)
    for e in entries:
        e["image"] = images[e["image"]]
        e["bufferView"] = vmap[e["bufferView"]]
        if "bufferViews" in e:
            e["bufferViews"] = [vmap[v] for v in e["bufferViews"]]
    top.extras = {**top.extras, "mip0": entries}
    return len(entries)


def node_paths(g: G.GLTF2) -> list[str]:
    """Every node's path under the prefab's root."""
    out: list[str] = []

    def walk(i: int, names: list[str]) -> None:
        path = names + [g.nodes[i].name or ""]
        out.append(relative(path))
        for c in g.nodes[i].children or []:
            walk(c, path)

    for s in g.scenes:
        for r in s.nodes:
            walk(r, [])
    return out


def mesh_data(g: G.GLTF2) -> list[tuple]:
    """Each mesh's name and its primitives' accessor bytes, in order."""
    blob = g.binary_blob()

    def data(a: int) -> bytes:
        acc = g.accessors[a]
        bv = g.bufferViews[acc.bufferView]
        start = (bv.byteOffset or 0) + (acc.byteOffset or 0)
        return blob[start:start + bv.byteLength - (acc.byteOffset or 0)]

    return [(m.name, [tuple(sorted((k, data(v)) for k, v in vars(p.attributes).items() if v is not None)) + (data(p.indices) if p.indices is not None else b"",)
                      for p in m.primitives]) for m in g.meshes]


def check(src: G.GLTF2, out: G.GLTF2, prefixes: list[str]) -> None:
    """The trimmed GLB: none of the hidden pieces, and every other mesh's data as the source's."""
    assert not any(hidden(p, prefixes) for p in node_paths(out)), "a hidden piece is still there"
    shown_src = set()

    def walk(i: int, names: list[str]) -> None:
        path = names + [src.nodes[i].name or ""]
        if hidden(relative(path), prefixes):
            return
        if src.nodes[i].mesh is not None:
            shown_src.add(src.nodes[i].mesh)
        for c in src.nodes[i].children or []:
            walk(c, path)

    for s in src.scenes:
        for r in s.nodes:
            walk(r, [])
    want = [d for k, d in enumerate(mesh_data(src)) if k in shown_src]
    assert mesh_data(out) == want, "a kept mesh's data changed"
    def slots(g: G.GLTF2) -> dict[str, list]:
        return {m.name: [g.images[image_of(g.textures[ref_index(r)])].name for r in texture_refs(m)] for m in g.materials}

    want_slots = slots(src)
    for name, images in slots(out).items():
        assert images == want_slots[name], f"{name}: its textures name {images}, the source's {want_slots[name]}"


def make(sid: str, src: Path, out: Path) -> None:
    dest = out / sid
    dest.mkdir(parents=True, exist_ok=True)
    for name in SCENES:
        path = src / sid / f"{sid}{name}"
        if not path.exists():
            continue
        g = load(path)
        before = path.stat().st_size
        names = [im.name for im in g.images]
        images, dropped = trim(g, HIDDEN[sid])
        g.save_binary(str(dest / f"{sid}{name}"))
        trimmed = load(dest / f"{sid}{name}")
        check(load(path), trimmed, HIDDEN[sid])
        line = f"{sid}{name}: {dropped} nodes dropped, {len(images)} images kept; {before / 1e6:.1f} -> {(dest / f'{sid}{name}').stat().st_size / 1e6:.1f} MB"
        if name in TOPS and (src / sid / f"{sid}{TOPS[name]}").exists():
            tpath = src / sid / f"{sid}{TOPS[name]}"
            top = load(tpath)
            n = trim_top(top, images)
            top.save_binary(str(dest / f"{sid}{TOPS[name]}"))
            # (each entry names the same image it did, by the image's name)
            back = {new: old for old, new in images.items()}
            for e in load(dest / f"{sid}{TOPS[name]}").extras["mip0"]:
                assert trimmed.images[e["image"]].name == names[back[e["image"]]], f"{TOPS[name]}: entry {e} names another image"
            line += f"; {TOPS[name]} {n} entries, {tpath.stat().st_size / 1e6:.1f} -> {(dest / f'{sid}{TOPS[name]}').stat().st_size / 1e6:.1f} MB"
        print(line)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("ids", nargs="*", default=list(HIDDEN))
    ap.add_argument("--src", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    for sid in a.ids:
        make(sid, a.src, a.out)


if __name__ == "__main__":
    main()
